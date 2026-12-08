-- Cambio de regla: 5 cortes pagos y el 6° es GRATIS.
-- Ejecutar UNA VEZ en el SQL Editor del Supabase de la APP DE CLIENTES.
-- (Reemplaza a migracion-regalo-10.sql: no hace falta correr aquel si corrés este.)

create or replace function public.admin_agregar_sello(p_cliente uuid, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.tarjetas;
begin
  if not public.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if not exists (select 1 from public.perfiles where id = p_cliente and rol = 'cliente' and activo) then
    raise exception 'Cliente inexistente o inactivo';
  end if;

  t := public._tarjeta_activa(p_cliente);
  if t.estado = 'completa' then
    raise exception 'La tarjeta ya está completa. Marcá el premio como utilizado para empezar una nueva.';
  end if;

  update public.tarjetas
     set sellos        = sellos + 1,
         estado        = case when sellos + 1 >= 5 then 'completa' else 'en_curso' end,
         completada_en = case when sellos + 1 >= 5 then now() else null end
   where id = t.id
   returning * into t;

  insert into public.movimientos (cliente_id, tarjeta_id, tipo, sellos_despues, nota, admin_id)
  values (p_cliente, t.id, 'sello_agregado', t.sellos, nullif(trim(p_nota), ''), auth.uid());

  return jsonb_build_object('sellos', t.sellos, 'estado', t.estado);
end $$;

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
               estado = case when sellos + 1 >= 5 then 'completa' else 'en_curso' end,
               completada_en = case when sellos + 1 >= 5 then v_ts else null end
         where id = t.id;
        v_nuevos := v_nuevos + 1;
      end if;
    end if;
  end loop;

  return jsonb_build_object('nuevos', v_nuevos, 'anulados', v_anulados, 'canjes', v_canjes, 'pendientes', v_pend);
end $$;

revoke all on function public.sync_aplicar(uuid, jsonb, date) from public, anon, authenticated;
grant execute on function public.sync_aplicar(uuid, jsonb, date) to service_role;

-- Las tarjetas en curso que ya tienen 5 o más sellos pasan a "premio disponible".
update public.tarjetas
   set estado = 'completa', completada_en = coalesce(completada_en, now())
 where estado = 'en_curso' and sellos >= 5;
