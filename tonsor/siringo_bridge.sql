-- =====================================================================
--  PUENTE SIRINGO BARBER CLIENTES  →  TONSOR OS      (ejecutar en TONSOR)
--  Supabase de TONSOR OS → SQL Editor → New query
--
--  Qué hace:
--   · Agrega 1 tabla y 1 función NUEVAS. NO modifica ni lee de forma
--     distinta ninguna tabla existente de TONSOR OS.
--   · La función devuelve SOLO los clientes y los cortes de tu barbería
--     (empresa "SIRINGO BARBER"), nunca datos de otras empresas.
--   · Solo responde si se le pasa el token secreto (guardado como hash).
--
--  Pasos:
--   1) Ejecutá la consulta A y copiá el resultado: es tu TOKEN secreto.
--   2) Ejecutá la consulta B (verificá que devuelva 1 fila: tu empresa).
--   3) Ejecutá la consulta C (cambiando PEGAR_TOKEN_AQUI por el token).
--   4) Ejecutá el resto del archivo (tabla + función).
--   5) Ejecutá la consulta D para confirmar cómo se llaman tus servicios.
-- =====================================================================

-- A) Generar un token aleatorio (guardalo, se usa luego en Vercel)
-- select encode(extensions.gen_random_bytes(24), 'hex') as token;

-- B) Verificar que se encuentra tu empresa (debe ser 1 fila)
-- select id, nombre from public.empresas where nombre ilike 'siringo barber';

-- D) Ver cómo están cargados los servicios en las visitas (ejecutar al final)
-- select servicio, count(*) from public.visitas
--  where empresa_id = (select empresa_id from public.siringo_bridge_config)
--  group by 1 order by 2 desc;

-- ---------- Tabla de configuración (solo accesible desde la función) ---------
create table if not exists public.siringo_bridge_config (
  id         int primary key default 1 check (id = 1),
  token_hash text not null,
  empresa_id text not null
);
alter table public.siringo_bridge_config enable row level security;   -- sin políticas = nadie accede directo
revoke all on public.siringo_bridge_config from anon, authenticated;

-- C) Guardar token y empresa (reemplazá PEGAR_TOKEN_AQUI por el token de la consulta A)
insert into public.siringo_bridge_config (id, token_hash, empresa_id)
select 1, encode(extensions.digest('PEGAR_TOKEN_AQUI', 'sha256'), 'hex'), e.id::text
  from public.empresas e
 where e.nombre ilike 'siringo barber'
 limit 1
on conflict (id) do update
  set token_hash = excluded.token_hash, empresa_id = excluded.empresa_id;

-- ---------- Función de lectura -------------------------------------------
create or replace function public.siringo_bridge(p_token text, p_desde date, p_servicios text[])
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare cfg public.siringo_bridge_config;
begin
  select * into cfg from public.siringo_bridge_config where id = 1;
  if not found or encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex') <> cfg.token_hash then
    perform pg_sleep(0.5);                                    -- frena intentos de adivinar el token
    raise exception 'No autorizado' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'clientes', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id::text, 'nombre', c.nombre, 'telefono', c.telefono))
        from public.clientes c
       where c.empresa_id::text = cfg.empresa_id
    ), '[]'::jsonb),
    'visitas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', v.id::text, 'cliente_id', v.cliente_id::text,
               'fecha', v.fecha, 'hora', v.hora, 'servicio', v.servicio, 'precio', v.precio))
        from public.visitas v
       where v.empresa_id::text = cfg.empresa_id
         and v.fecha >= p_desde
         and lower(btrim(v.servicio)) in (select lower(btrim(s)) from unnest(p_servicios) s)
    ), '[]'::jsonb)
  );
end $$;

revoke all on function public.siringo_bridge(text, date, text[]) from public;
grant execute on function public.siringo_bridge(text, date, text[]) to anon, authenticated;
