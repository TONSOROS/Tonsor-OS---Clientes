-- =====================================================================
--  SIRINGO BARBER CLIENTES · Esquema de base de datos (Supabase)
--  Proyecto 100% independiente de TONSOR OS.
--  Pegar completo en: Supabase → SQL Editor → New query → Run
-- =====================================================================
--  Modelo de seguridad
--   · RLS activado en todas las tablas.
--   · Nadie (ni clientes ni admin) escribe directo en las tablas desde el
--     navegador: no existen políticas de INSERT/UPDATE/DELETE.
--   · Los clientes solo pueden LEER su propio perfil y su tarjeta mediante
--     la función mi_tarjeta() (devuelve únicamente datos propios).
--   · Los sellos y premios se modifican solo con funciones admin_*, que
--     verifican en el servidor que quien llama es administrador.
--   · Crear/editar/eliminar usuarios pasa por /api/clientes (Vercel), que usa
--     la service_role key del lado servidor (nunca expuesta al navegador).
-- =====================================================================

-- ---------- TABLAS ----------------------------------------------------

create table if not exists public.perfiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  usuario    text not null unique check (usuario ~ '^[a-z0-9._-]{3,30}$'),
  nombre     text not null,
  telefono   text,
  rol        text not null default 'cliente' check (rol in ('cliente','admin')),
  activo     boolean not null default true,
  creado_en  timestamptz not null default now()
);

create table if not exists public.tarjetas (
  id             uuid primary key default gen_random_uuid(),
  cliente_id     uuid not null references public.perfiles(id) on delete cascade,
  sellos         int  not null default 0 check (sellos between 0 and 10),
  estado         text not null default 'en_curso' check (estado in ('en_curso','completa','canjeada')),
  creada_en      timestamptz not null default now(),
  completada_en  timestamptz,
  canjeada_en    timestamptz
);

-- Un cliente solo puede tener UNA tarjeta activa (en curso o completa)
create unique index if not exists tarjetas_una_activa
  on public.tarjetas (cliente_id) where estado in ('en_curso','completa');

create table if not exists public.movimientos (
  id              bigint generated always as identity primary key,
  cliente_id      uuid not null references public.perfiles(id) on delete cascade,
  tarjeta_id      uuid references public.tarjetas(id) on delete set null,
  tipo            text not null check (tipo in ('sello_agregado','sello_quitado','premio_canjeado')),
  sellos_despues  int  not null,
  nota            text,
  anulado         boolean not null default false,   -- true si el sello fue quitado por corrección
  admin_id        uuid references auth.users(id) on delete set null,
  creado_en       timestamptz not null default now()
);

create index if not exists movimientos_cliente_idx on public.movimientos (cliente_id, creado_en desc);

-- ---------- RLS -------------------------------------------------------

alter table public.perfiles    enable row level security;
alter table public.tarjetas    enable row level security;
alter table public.movimientos enable row level security;

-- Quitar cualquier permiso directo y devolver solo lo mínimo
revoke all on public.perfiles, public.tarjetas, public.movimientos from anon, authenticated;
grant select on public.perfiles to authenticated;

-- El servidor (api/*.js) usa service_role. En proyectos nuevos de Supabase no siempre
-- tiene permisos sobre tablas creadas por SQL, así que se los damos explícitamente.
grant usage on schema public to service_role;
grant all on public.perfiles, public.tarjetas, public.movimientos to service_role;

-- Cada usuario lee únicamente su propia fila. Sin políticas de escritura.
drop policy if exists perfiles_select_propio on public.perfiles;
create policy perfiles_select_propio on public.perfiles
  for select to authenticated using (id = auth.uid());

-- tarjetas y movimientos: sin políticas = acceso directo denegado.
-- Se consultan solo a través de las funciones de abajo.

-- ---------- TRIGGERS --------------------------------------------------

-- Al crearse un usuario de Auth → se crea su perfil (siempre rol 'cliente').
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_usuario text;
begin
  v_usuario := lower(coalesce(nullif(new.raw_user_meta_data->>'usuario',''), split_part(new.email,'@',1)));
  insert into public.perfiles (id, usuario, nombre, telefono)
  values (
    new.id,
    v_usuario,
    coalesce(nullif(new.raw_user_meta_data->>'nombre',''), v_usuario),
    nullif(new.raw_user_meta_data->>'telefono','')
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Al crearse un perfil de cliente → se crea su primera tarjeta.
create or replace function public.crear_tarjeta_inicial()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.rol = 'cliente' then
    insert into public.tarjetas (cliente_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;

drop trigger if exists perfiles_tarjeta_inicial on public.perfiles;
create trigger perfiles_tarjeta_inicial
  after insert on public.perfiles
  for each row execute function public.crear_tarjeta_inicial();

-- ---------- FUNCIONES AUXILIARES --------------------------------------

create or replace function public.es_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.perfiles
    where id = auth.uid() and rol = 'admin' and activo
  );
$$;

-- Devuelve (y bloquea) la tarjeta activa del cliente; la crea si no existe.
create or replace function public._tarjeta_activa(p_cliente uuid)
returns public.tarjetas language plpgsql security definer set search_path = public as $$
declare t public.tarjetas;
begin
  select * into t from public.tarjetas
   where cliente_id = p_cliente and estado in ('en_curso','completa')
   for update;
  if not found then
    insert into public.tarjetas (cliente_id) values (p_cliente) returning * into t;
  end if;
  return t;
end $$;

-- ---------- FUNCIONES DEL CLIENTE -------------------------------------

create or replace function public.mi_tarjeta()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  p public.perfiles;
  t public.tarjetas;
begin
  if v_uid is null then raise exception 'No autenticado' using errcode = '42501'; end if;

  select * into p from public.perfiles where id = v_uid and activo;
  if not found then raise exception 'Cuenta inactiva' using errcode = '42501'; end if;

  select * into t from public.tarjetas
   where cliente_id = v_uid and estado in ('en_curso','completa');

  return jsonb_build_object(
    'perfil', jsonb_build_object('usuario', p.usuario, 'nombre', p.nombre),
    'sellos', coalesce(t.sellos, 0),
    'estado', coalesce(t.estado, 'en_curso'),
    'fechas', coalesce((
        select jsonb_agg(m.creado_en order by m.creado_en, m.id)
          from public.movimientos m
         where m.tarjeta_id = t.id and m.tipo = 'sello_agregado' and not m.anulado
      ), '[]'::jsonb),
    'total_cortes', (select count(*) from public.movimientos m
                      where m.cliente_id = v_uid and m.tipo = 'sello_agregado' and not m.anulado),
    'ultimo_corte', (select max(m.creado_en) from public.movimientos m
                      where m.cliente_id = v_uid and m.tipo = 'sello_agregado' and not m.anulado),
    'premios_canjeados', (select count(*) from public.movimientos m
                           where m.cliente_id = v_uid and m.tipo = 'premio_canjeado'),
    -- Historial sin notas internas del admin
    'historial', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'tipo', h.tipo, 'creado_en', h.creado_en,
                 'anulado', h.anulado, 'sellos_despues', h.sellos_despues
               ) order by h.creado_en desc, h.id desc)
          from (select * from public.movimientos
                 where cliente_id = v_uid
                 order by creado_en desc, id desc limit 30) h
      ), '[]'::jsonb)
  );
end $$;

-- ---------- FUNCIONES DEL ADMIN ---------------------------------------

create or replace function public.admin_listar_clientes()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by lower(x.nombre))
    from (
      select p.id, p.usuario, p.nombre, p.telefono, p.activo, p.creado_en,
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
             'anulado', m.anulado, 'sellos_despues', m.sellos_despues
           ) order by m.creado_en desc, m.id desc)
      from (select * from public.movimientos
             where cliente_id = p_cliente
             order by creado_en desc, id desc limit 100) m
  ), '[]'::jsonb);
end $$;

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
         estado        = case when sellos + 1 >= 10 then 'completa' else 'en_curso' end,
         completada_en = case when sellos + 1 >= 10 then now() else null end
   where id = t.id
   returning * into t;

  insert into public.movimientos (cliente_id, tarjeta_id, tipo, sellos_despues, nota, admin_id)
  values (p_cliente, t.id, 'sello_agregado', t.sellos, nullif(trim(p_nota), ''), auth.uid());

  return jsonb_build_object('sellos', t.sellos, 'estado', t.estado);
end $$;

create or replace function public.admin_quitar_sello(p_cliente uuid, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.tarjetas;
begin
  if not public.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;

  t := public._tarjeta_activa(p_cliente);
  if t.sellos <= 0 then
    raise exception 'La tarjeta actual no tiene sellos para quitar.';
  end if;

  update public.tarjetas
     set sellos = sellos - 1, estado = 'en_curso', completada_en = null
   where id = t.id
   returning * into t;

  -- Marca como anulado el último sello cargado en esta tarjeta
  update public.movimientos set anulado = true
   where id = (select id from public.movimientos
                where tarjeta_id = t.id and tipo = 'sello_agregado' and not anulado
                order by creado_en desc, id desc limit 1);

  insert into public.movimientos (cliente_id, tarjeta_id, tipo, sellos_despues, nota, admin_id)
  values (p_cliente, t.id, 'sello_quitado', t.sellos, nullif(trim(p_nota), ''), auth.uid());

  return jsonb_build_object('sellos', t.sellos, 'estado', t.estado);
end $$;

create or replace function public.admin_canjear_premio(p_cliente uuid, p_nota text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.tarjetas;
begin
  if not public.es_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;

  t := public._tarjeta_activa(p_cliente);
  if t.estado <> 'completa' then
    raise exception 'La tarjeta todavía no está completa.';
  end if;

  update public.tarjetas set estado = 'canjeada', canjeada_en = now() where id = t.id;

  insert into public.movimientos (cliente_id, tarjeta_id, tipo, sellos_despues, nota, admin_id)
  values (p_cliente, t.id, 'premio_canjeado', t.sellos, nullif(trim(p_nota), ''), auth.uid());

  -- Arranca una tarjeta nueva
  insert into public.tarjetas (cliente_id) values (p_cliente);

  return jsonb_build_object('sellos', 0, 'estado', 'en_curso');
end $$;

-- ---------- PERMISOS DE EJECUCIÓN -------------------------------------

revoke all on function public.handle_new_user()          from public, anon, authenticated;
revoke all on function public.crear_tarjeta_inicial()    from public, anon, authenticated;
revoke all on function public._tarjeta_activa(uuid)      from public, anon, authenticated;

revoke all on function public.es_admin()                              from public, anon;
revoke all on function public.mi_tarjeta()                            from public, anon;
revoke all on function public.admin_listar_clientes()                 from public, anon;
revoke all on function public.admin_historial(uuid)                   from public, anon;
revoke all on function public.admin_agregar_sello(uuid, text)         from public, anon;
revoke all on function public.admin_quitar_sello(uuid, text)          from public, anon;
revoke all on function public.admin_canjear_premio(uuid, text)        from public, anon;

grant execute on function public.es_admin()                           to authenticated;
grant execute on function public.mi_tarjeta()                         to authenticated;
grant execute on function public.admin_listar_clientes()              to authenticated;
grant execute on function public.admin_historial(uuid)                to authenticated;
grant execute on function public.admin_agregar_sello(uuid, text)      to authenticated;
grant execute on function public.admin_quitar_sello(uuid, text)       to authenticated;
grant execute on function public.admin_canjear_premio(uuid, text)     to authenticated;

-- =====================================================================
--  PASO FINAL (después de crear tu usuario admin en Authentication → Users)
--  Reemplazá 'admin' por el usuario que elegiste (la parte antes del @):
--
--    update public.perfiles set rol = 'admin' where usuario = 'admin';
--    delete from public.tarjetas
--     where cliente_id = (select id from public.perfiles where usuario = 'admin');
-- =====================================================================
