-- =====================================================================
--  SIRINGO BARBER CLIENTES · Migración "vínculo con TONSOR OS"
--  Ejecutar DESPUÉS de schema.sql, en el Supabase de la app de clientes
--  (el proyecto nuevo, no el de TONSOR OS).
-- =====================================================================

-- ---------- Campos de vínculo -----------------------------------------
alter table public.perfiles
  add column if not exists tonsor_cliente_id text;
create unique index if not exists perfiles_tonsor_cliente_uidx
  on public.perfiles (tonsor_cliente_id) where tonsor_cliente_id is not null;

alter table public.movimientos
  add column if not exists origen text not null default 'manual' check (origen in ('manual','tonsor')),
  add column if not exists tonsor_visita_id text,
  add column if not exists anulado_por_sync boolean not null default false;
-- Una visita de TONSOR solo puede generar un movimiento (evita duplicados)
create unique index if not exists movimientos_tonsor_visita_uidx
  on public.movimientos (tonsor_visita_id) where tonsor_visita_id is not null;

create table if not exists public.ajustes (
  clave text primary key,
  valor text not null
);
alter table public.ajustes enable row level security;
revoke all on public.ajustes from anon, authenticated;
grant all on public.ajustes to service_role;

-- ---------- Aplicar los cortes de TONSOR a la tarjeta ------------------
-- Solo la ejecuta el servidor (service_role) desde /api/sync.
--  · Cada visita nueva "corte"/"corte + barba" suma un sello.
--  · Si la tarjeta está completa y llega un corte con precio 0 → es el corte
--    gratis: se marca el premio como utilizado y empieza una tarjeta nueva.
--  · Si está completa y llega un corte pago → queda en espera hasta que se
--    marque el premio como utilizado (no se pierde, se cuenta después).
--  · Si una visita se borra (o deja de ser corte) en TONSOR, se anula su sello.
create or replace function public.sync_aplicar(p_cliente uuid, p_visitas jsonb, p_desde date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t public.tarjetas;
  r record;
  v_hora text;
  v_ts timestamptz;
  v_nuevos int := 0;
  v_anulados int := 0;
  v_canjes int := 0;
  v_pend int := 0;
begin
  if not exists (select 1 from public.perfiles where id = p_cliente and rol = 'cliente' and activo) then
    return jsonb_build_object('nuevos', 0, 'anulados', 0, 'canjes', 0, 'pendientes', 0);
  end if;
  p_visitas := coalesce(p_visitas, '[]'::jsonb);

  -- 1) Sellos de visitas que ya no existen en TONSOR → anular
  for r in
    select m.id, m.tarjeta_id
      from public.movimientos m
     where m.cliente_id = p_cliente and m.origen = 'tonsor' and m.tipo = 'sello_agregado' and not m.anulado
       and m.creado_en >= (p_desde::timestamp at time zone 'America/Argentina/Buenos_Aires')
       and not exists (select 1 from jsonb_array_elements(p_visitas) e where e->>'id' = m.tonsor_visita_id)
  loop
    t := public._tarjeta_activa(p_cliente);
    update public.movimientos set anulado = true, anulado_por_sync = true where id = r.id;
    if r.tarjeta_id = t.id then
      update public.tarjetas
         set sellos = greatest(sellos - 1, 0), estado = 'en_curso', completada_en = null
       where id = t.id;
    end if;
    v_anulados := v_anulados + 1;
  end loop;

  -- 1b) Visitas que habían sido anuladas por la sincronización y volvieron a
  --     aparecer en TONSOR (ej: se editó el servicio): se reprocesan como nuevas.
  --     (Los sellos que anuló el admin a mano NO se tocan.)
  delete from public.movimientos m
   where m.cliente_id = p_cliente and m.origen = 'tonsor' and m.anulado_por_sync
     and exists (select 1 from jsonb_array_elements(p_visitas) e where e->>'id' = m.tonsor_visita_id);

  -- 2) Visitas nuevas, en orden cronológico
  for r in
    select e->>'id' as vid,
           (e->>'fecha')::date as fecha,
           nullif(e->>'hora', '') as hora,
           nullif(e->>'precio', '')::numeric as precio
      from jsonb_array_elements(p_visitas) e
     where not exists (select 1 from public.movimientos m where m.tonsor_visita_id = e->>'id')
     order by (e->>'fecha')::date, nullif(e->>'hora', ''), e->>'id'
  loop
    v_hora := coalesce((regexp_match(r.hora, '^(?:[01]?[0-9]|2[0-3]):[0-5][0-9]'))[1], '12:00');
    v_ts := ((r.fecha::text || ' ' || v_hora)::timestamp) at time zone 'America/Argentina/Buenos_Aires';

    t := public._tarjeta_activa(p_cliente);

    if t.estado = 'completa' then
      if coalesce(r.precio, 0) = 0 then
        insert into public.movimientos (cliente_id, tarjeta_id, tipo, sellos_despues, nota, origen, tonsor_visita_id, creado_en)
        values (p_cliente, t.id, 'premio_canjeado', t.sellos, 'Corte gratis cargado en TONSOR OS', 'tonsor', r.vid, v_ts)
        on conflict do nothing;
        if found then
          update public.tarjetas set estado = 'canjeada', canjeada_en = v_ts where id = t.id;
          insert into public.tarjetas (cliente_id) values (p_cliente);
          v_canjes := v_canjes + 1;
        end if;
      else
        v_pend := v_pend + 1;   -- corte pago mientras hay premio sin usar
      end if;
    else
      insert into public.movimientos (cliente_id, tarjeta_id, tipo, sellos_despues, origen, tonsor_visita_id, creado_en)
      values (p_cliente, t.id, 'sello_agregado', t.sellos + 1, 'tonsor', r.vid, v_ts)
      on conflict do nothing;
      if found then
        update public.tarjetas
           set sellos = sellos + 1,
               estado = case when sellos + 1 >= 10 then 'completa' else 'en_curso' end,
               completada_en = case when sellos + 1 >= 10 then v_ts else null end
         where id = t.id;
        v_nuevos := v_nuevos + 1;
      end if;
    end if;
  end loop;

  return jsonb_build_object('nuevos', v_nuevos, 'anulados', v_anulados, 'canjes', v_canjes, 'pendientes', v_pend);
end $$;

revoke all on function public.sync_aplicar(uuid, jsonb, date) from public, anon, authenticated;
grant execute on function public.sync_aplicar(uuid, jsonb, date) to service_role;

-- ---------- Listado y historial del admin (ahora con datos del vínculo) ---
create or replace function public.admin_listar_clientes()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by lower(x.nombre))
    from (
      select p.id, p.usuario, p.nombre, p.telefono, p.activo, p.creado_en,
             (p.tonsor_cliente_id is not null) as vinculado,
             coalesce(t.sellos, 0)            as sellos,
             coalesce(t.estado, 'en_curso')   as estado,
             (select count(*) from public.movimientos m
               where m.cliente_id = p.id and m.tipo = 'sello_agregado' and not m.anulado) as total_cortes,
             (select max(m.creado_en) from public.movimientos m
               where m.cliente_id = p.id and m.tipo = 'sello_agregado' and not m.anulado) as ultimo_corte,
             (select count(*) from public.movimientos m
               where m.cliente_id = p.id and m.tipo = 'premio_canjeado') as premios_canjeados
        from public.perfiles p
        left join public.tarjetas t
               on t.cliente_id = p.id and t.estado in ('en_curso','completa')
       where p.rol = 'cliente'
    ) x
  ), '[]'::jsonb);
end $$;

create or replace function public.admin_historial(p_cliente uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', m.id, 'tipo', m.tipo, 'creado_en', m.creado_en, 'nota', m.nota,
             'anulado', m.anulado, 'sellos_despues', m.sellos_despues, 'origen', m.origen
           ) order by m.creado_en desc, m.id desc)
      from (select * from public.movimientos
             where cliente_id = p_cliente
             order by creado_en desc, id desc limit 100) m
  ), '[]'::jsonb);
end $$;
