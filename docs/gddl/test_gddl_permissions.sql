-- Permisos de las tablas y RPC GDDL en staging (zcl_lu). Todo en transacción con ROLLBACK.
\set ON_ERROR_STOP 1
begin;
insert into public.admins (user_id) values ('11111111-1111-1111-1111-111111111111') on conflict do nothing;
-- 1. anon no puede leer gddl_sync_runs ni ejecutar la RPC; authenticated no admin tampoco puede aplicar
do $$ begin
  assert not has_table_privilege('anon', 'public.gddl_sync_runs', 'SELECT'), 'anon lee gddl_sync_runs';
  assert not has_table_privilege('authenticated', 'public.gddl_sync_runs', 'SELECT'), 'authenticated lee gddl_sync_runs';
  assert not has_function_privilege('anon', 'public.gddl_apply_run(bigint)', 'EXECUTE'), 'anon ejecuta gddl_apply_run';
  assert has_function_privilege('authenticated', 'public.gddl_apply_run(bigint)', 'EXECUTE'), 'authenticated sin EXECUTE (la comprobación de admin va dentro)';
  assert has_table_privilege('anon', 'public.gddl_tags', 'SELECT'), 'anon sin lectura de gddl_tags';
  assert has_table_privilege('anon', 'public.level_gddl_tags', 'SELECT'), 'anon sin lectura de level_gddl_tags';
  assert not has_table_privilege('anon', 'public.gddl_tags', 'INSERT'), 'anon puede insertar en gddl_tags';
  assert not has_table_privilege('authenticated', 'public.level_gddl_tags', 'UPDATE'), 'authenticated puede modificar tags';
end $$;
select 'OK: privilegios de tablas y RPC como se espera' as check_1;

-- 2. RLS activado en las tablas nuevas
do $$ begin
  assert (select relrowsecurity from pg_class where oid = 'public.gddl_sync_runs'::regclass), 'RLS off en gddl_sync_runs';
  assert (select relrowsecurity from pg_class where oid = 'public.gddl_tags'::regclass), 'RLS off en gddl_tags';
  assert (select relrowsecurity from pg_class where oid = 'public.level_gddl_tags'::regclass), 'RLS off en level_gddl_tags';
end $$;
select 'OK: RLS activado en tablas GDDL' as check_2;

-- 3. Un usuario no admin recibe rechazo al aplicar (con JWT de no admin)
select set_config('request.jwt.claims', json_build_object('sub','22222222-2222-2222-2222-222222222222')::text, true);
insert into public.gddl_sync_runs (created_by, payload) values (null, '{"expected_pos":{},"order_ids":[],"catalog":[],"updates":[]}') returning id as rid \gset
do $$ begin
  begin perform public.gddl_apply_run((select id from public.gddl_sync_runs where payload->'updates' = '[]' order by id desc limit 1));
        raise exception 'NO_DEBERIA_APLICAR';
  exception when others then assert sqlerrm like '%Solo administradores%', 'error inesperado: ' || sqlerrm; end;
end $$;
select 'OK: no administrador => rechazo al aplicar' as check_3;
rollback;
select 'ROLLBACK' as fin;
