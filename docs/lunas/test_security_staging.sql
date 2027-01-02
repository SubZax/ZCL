-- Pruebas de seguridad en staging: privilegios de RPC, RLS y políticas. Termina en ROLLBACK. Solo staging.
\set ON_ERROR_STOP 1
begin;

do $$
declare r record; n int;
begin
  -- S1. Funciones de trigger e internas no ejecutables por anon ni authenticated
  for r in select f from unnest(array[
      'public._assign_moon_value(bigint)', 'public._moon_write_guard()', 'public._moon_value_audit()',
      'public._level_moon_curve(bigint)', 'public.link_record_user()', 'public.notify_submission()']) f loop
    if has_function_privilege('anon', r.f, 'EXECUTE') or has_function_privilege('authenticated', r.f, 'EXECUTE') then
      raise exception 'S1 FALLA: % ejecutable por la API', r.f;
    end if;
  end loop;
  raise notice 'S1 OK: funciones internas y de trigger no se ejecutan por la API';

  -- S2. Funciones de corrección: anon no; authenticated sí (las comprobaciones están dentro de cada función)
  for r in select f from unnest(array[
      'public.admin_request_moon_correction(bigint,integer,text)',
      'public.admin_decide_moon_correction(bigint,boolean,text)',
      'public.admin_cancel_moon_correction(bigint)', 'public.is_owner()']) f loop
    if has_function_privilege('anon', r.f, 'EXECUTE') then raise exception 'S2 FALLA: anon ejecuta %', r.f; end if;
    if not has_function_privilege('authenticated', r.f, 'EXECUTE') then raise exception 'S2 FALLA: authenticated no ejecuta %', r.f; end if;
  end loop;
  raise notice 'S2 OK: funciones de corrección solo para usuarios autenticados';

  -- S3. Todas las funciones SECURITY DEFINER del esquema público fijan search_path
  select count(*) into n from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
  if n <> 0 then raise exception 'S3 FALLA: % funciones SECURITY DEFINER sin search_path fijo', n; end if;
  raise notice 'S3 OK: todas las funciones SECURITY DEFINER fijan search_path';

  -- S4. RLS activado en las tablas nuevas y sin políticas de escritura para la API
  select count(*) into n from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
   where ns.nspname = 'public' and c.relname in ('admins', 'moon_corrections', 'moon_value_audit', 'gddl_sync_runs', 'gddl_tags', 'level_gddl_tags')
     and c.relrowsecurity;
  if n <> 6 then raise exception 'S4 FALLA: RLS activo en % de 6 tablas', n; end if;
  if exists (select 1 from pg_policies where tablename in ('admins', 'moon_corrections', 'moon_value_audit', 'gddl_sync_runs')
               and cmd <> 'SELECT') then
    raise exception 'S4 FALLA: hay políticas de escritura en tablas de administración';
  end if;
  if exists (select 1 from information_schema.role_table_grants
              where table_name in ('admins', 'moon_corrections', 'moon_value_audit', 'gddl_sync_runs')
                and grantee in ('anon', 'authenticated') and privilege_type <> 'SELECT') then
    raise exception 'S4 FALLA: privilegios de escritura concedidos en tablas de administración';
  end if;
  raise notice 'S4 OK: RLS activo; sin escritura directa en tablas de administración';

  -- S5. Las tablas de administración no son legibles por anon (comportamiento, no privilegio).
  -- admins conserva SELECT para anon a propósito: con RLS devuelve cero filas; quitar el privilegio
  -- haría fallar la carga pública de la web (loadDB) con error de permisos en lugar de lista vacía.
  if exists (select 1 from information_schema.role_table_grants
              where table_name in ('moon_corrections', 'moon_value_audit') and grantee = 'anon') then
    raise exception 'S5 FALLA: anon tiene privilegio sobre una tabla de auditoría o correcciones';
  end if;
  set local role anon;
  select count(*) into n from public.admins;          -- RLS: cero filas
  reset role;
  if n <> 0 then raise exception 'S5 FALLA: anon ve % filas de admins', n; end if;
  begin
    set local role anon;
    perform 1 from public.moon_corrections;            -- sin privilegio: debe fallar
    reset role;
    raise exception 'S5 FALLA: anon lee moon_corrections';
  exception when insufficient_privilege then
    reset role;
  end;
  raise notice 'S5 OK: anon no lee tablas de administración (admins sin filas; correcciones denegadas)';

  -- S6. La política pública de admins ya no existe; anon no recibe filas de admins
  if exists (select 1 from pg_policies where tablename = 'admins' and cmd = 'SELECT' and roles::text = '{public}' and qual = 'true') then
    raise exception 'S6 FALLA: admins conserva la política pública SELECT true';
  end if;
  set local role anon;
  select count(*) into n from public.admins;
  reset role;
  if n <> 0 then raise exception 'S6 FALLA: anon ve % filas de admins', n; end if;
  raise notice 'S6 OK: admins solo legible por usuarios autenticados (anon sin filas)';
end $$;
rollback;
