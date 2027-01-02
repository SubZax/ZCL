-- Pruebas de correcciones de lunas en staging. Todo ocurre en una transacción que termina en ROLLBACK.
-- Ejecutar SOLO en staging (zcl_lu). Nunca en producción.
-- Uso: psql -h /tmp/pgfase0 -p 55432 -d zcl_lu -X -v ON_ERROR_STOP=1 -f test_moon_corrections_staging.sql
-- Usuarios de prueba (solo existen dentro de la transacción):
--   A = solicita (moon_request)   B = aprueba (moon_approve)   C = admin sin capacidades   D = no administrador
\set ON_ERROR_STOP 1
begin;

-- Semillas (como propietario de la base de datos)
insert into public.admins (user_id)
  select v from (values ('11111111-1111-1111-1111-111111111111'::uuid), ('33333333-3333-3333-3333-333333333333'::uuid)) x(v)
  where not exists (select 1 from public.admins a where a.user_id = x.v);
insert into public.admin_capabilities (user_id, capability) values
  ('11111111-2222-3333-4444-555555555555', 'moon_request'),
  ('11111111-2222-3333-4444-555555555555', 'moon_approve'),  -- A tiene ambas: la regla que se prueba es la autoaprobación
  ('11111111-1111-1111-1111-111111111111', 'moon_approve')
on conflict do nothing;

create temp table t_pre as select id, moon_value from public.levels;
create temp table t_pre_pts as select round(sum((public._player_standing(p)).points), 2) as pts
  from (select distinct player_lc as p from public.records) x;

create function pg_temp.as_user(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid)::text, true)
$$;

-- Ejecuta p_sql y exige un error cuyo mensaje case con p_pattern (LIKE)
create function pg_temp.expect_err(p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'SE_ESPERABA_ERROR (%) en: %', p_pattern, p_sql;
exception when raise_exception then
  if sqlerrm like 'SE_ESPERABA_ERROR%' then raise; end if;
  if sqlerrm like p_pattern then return; end if;
  raise exception 'MENSAJE INESPERADO (esperado %): %', p_pattern, sqlerrm;
when insufficient_privilege then
  if p_pattern = '%permission denied%' or p_pattern like '%privilegio%' then return; end if;
  raise exception 'PRIVILEGIO INESPERADO en %: %', p_sql, sqlerrm;
end $$;

do $$
declare
  A uuid := '11111111-2222-3333-4444-555555555555';
  B uuid := '11111111-1111-1111-1111-111111111111';
  C uuid := '33333333-3333-3333-3333-333333333333';
  D uuid := '22222222-2222-2222-2222-222222222222';
  L1 bigint; L2 bigint; L3 bigint;
  old1 int; new1 int; old2 int; new2 int; v int; n int; rid1 bigint; rid2 bigint; rid3 bigint; rid4 bigint;
  a_row record;
  pts_after numeric;
begin
  select id into L1 from public.levels where difficulty = 'Easy Demon' order by pos limit 1;
  select id into L2 from public.levels where difficulty = 'Easy Demon' and id <> L1 order by pos limit 1;
  select id into L3 from public.levels where difficulty = 'Easy Demon' and id not in (L1, L2) order by pos limit 1;
  select moon_value into old1 from public.levels where id = L1;
  select moon_value into old2 from public.levels where id = L2;
  new1 := case when old1 >= 30 then old1 - 7 else old1 + 7 end;
  new2 := case when old2 >= 30 then old2 - 5 else old2 + 5 end;

  -- Permisos: sin sesión de administrador o sin capacidad
  execute 'set local role authenticated';

  perform pg_temp.as_user(D);
  perform pg_temp.expect_err(format('select public.admin_request_moon_correction(%s, %s, ''motivo de prueba válido'')', L1, new1), '%Solo administradores%');
  raise notice 'C1 OK: no administrador no puede solicitar';

  perform pg_temp.as_user(C);
  perform pg_temp.expect_err(format('select public.admin_request_moon_correction(%s, %s, ''motivo de prueba válido'')', L1, new1), '%No tienes permiso para solicitar%');
  raise notice 'C2 OK: administrador sin capacidad moon_request no puede solicitar';

  perform pg_temp.as_user(A);
  perform pg_temp.expect_err(format('select public.admin_request_moon_correction(%s, 0, ''motivo de prueba válido'')', L1), '%entre 1 y 65%');
  perform pg_temp.expect_err(format('select public.admin_request_moon_correction(%s, %s, ''corta'')', L1, new1), '%al menos 10%');
  perform pg_temp.expect_err(format('select public.admin_request_moon_correction(%s, %s, ''motivo de prueba válido'')', L1, old1), '%igual al actual%');
  perform pg_temp.expect_err(format('select public.admin_request_moon_correction((select id from public.levels where difficulty = ''Extreme Demon'' limit 1), 10, ''motivo de prueba válido'')'), '%Solo los niveles%');
  raise notice 'C3 OK: valor fuera de rango, motivo corto, valor igual y nivel Extreme rechazados';

  -- Solicitud válida: no cambia la lunas todavía
  select public.admin_request_moon_correction(L1, new1, 'Motivo de prueba: ajuste individual de A') into rid1;
  select moon_value into v from public.levels where id = L1;
  if v <> old1 then raise exception 'C4 FALLA: la solicitud cambió el valor (%)', v; end if;
  if (select status from public.moon_corrections where id = rid1) <> 'pending' then raise exception 'C4 FALLA: estado inicial'; end if;
  raise notice 'C4 OK: solicitud pendiente sin cambiar el valor';

  perform pg_temp.expect_err(format('select public.admin_request_moon_correction(%s, %s, ''otra solicitud sobre el mismo nivel'')', L1, new1 + 1), '%hay una corrección pendiente%');
  raise notice 'C5 OK: una sola corrección pendiente por nivel';

  -- Separación de funciones: el solicitante no aprueba; quien no tiene moon_approve no aprueba
  perform pg_temp.expect_err(format('select public.admin_decide_moon_correction(%s, true, null)', rid1), '%Otro administrador%');
  perform pg_temp.as_user(C);
  perform pg_temp.expect_err(format('select public.admin_decide_moon_correction(%s, true, null)', rid1), '%No tienes permiso para aprobar%');
  raise notice 'C6 OK: el solicitante no se autoaprueba y sin moon_approve no se aprueba';

  -- Aprobación por B: aplica el cambio y audita
  perform pg_temp.as_user(B);
  perform public.admin_decide_moon_correction(rid1, true, 'Aprobado tras revisar el motivo');
  select moon_value into v from public.levels where id = L1;
  if v <> new1 then raise exception 'C7 FALLA: aprobación no aplicó (%)', v; end if;
  select * into a_row from public.moon_corrections where id = rid1;
  if a_row.status <> 'approved' or a_row.decided_by <> B or a_row.requested_by <> A then
    raise exception 'C7 FALLA: metadatos de la corrección incorrectos';
  end if;
  select count(*) into n from public.moon_value_audit
   where correction_id = rid1 and level_id = L1 and old_value = old1 and new_value = new1
     and requested_by = A and actor = B and reason = 'Motivo de prueba: ajuste individual de A';
  if n <> 1 then raise exception 'C7 FALLA: auditoría incompleta (%)', n; end if;
  raise notice 'C7 OK: aprobación aplica, registra quién solicitó, quién aprobó, valores, motivo y fecha';

  perform pg_temp.expect_err(format('select public.admin_decide_moon_correction(%s, true, null)', rid1), '%ya no está pendiente%');
  raise notice 'C8 OK: una corrección decidida no puede volver a decidirse';

  -- Rechazo: no cambia el valor
  perform pg_temp.as_user(A);
  select public.admin_request_moon_correction(L2, new2, 'Motivo de prueba: rechazo esperado') into rid2;
  perform pg_temp.as_user(B);
  perform public.admin_decide_moon_correction(rid2, false, 'No procede con esta evidencia');
  select moon_value into v from public.levels where id = L2;
  if v <> old2 then raise exception 'C9 FALLA: el rechazo cambió el valor'; end if;
  if (select status from public.moon_corrections where id = rid2) <> 'rejected' then raise exception 'C9 FALLA: estado rechazado'; end if;
  raise notice 'C9 OK: rechazo deja el valor intacto';

  -- Cancelación: solo quien solicitó
  perform pg_temp.as_user(A);
  select public.admin_request_moon_correction(L3, (select case when moon_value >= 30 then moon_value - 2 else moon_value + 2 end from public.levels where id = L3), 'Motivo de prueba: cancelación') into rid3;
  perform pg_temp.as_user(B);
  perform pg_temp.expect_err(format('select public.admin_cancel_moon_correction(%s)', rid3), '%Solo quien la solicitó%');
  perform pg_temp.as_user(A);
  perform public.admin_cancel_moon_correction(rid3);
  if (select status from public.moon_corrections where id = rid3) <> 'cancelled' then raise exception 'C10 FALLA: cancelación'; end if;
  raise notice 'C10 OK: solo el solicitante cancela, y la corrección cancelada no cambia nada';

  -- Valor obsoleto: si el valor cambió desde la solicitud, la aprobación falla
  select public.admin_request_moon_correction(L1, old1 + 3, 'Motivo de prueba: valor obsoleto') into rid4;
  -- Un cambio aprobado posterior (simulado como propietario, con la misma marca que usaría una corrección)
  reset role;
  perform set_config('zcl.moon_write', 'on', true);
  update public.levels set moon_value = new1 + 1 where id = L1;
  perform set_config('zcl.moon_write', 'off', true);
  execute 'set local role authenticated';
  perform pg_temp.as_user(B);
  perform pg_temp.expect_err(format('select public.admin_decide_moon_correction(%s, true, null)', rid4), '%El valor cambió desde la solicitud%');
  if (select status from public.moon_corrections where id = rid4) <> 'pending' then raise exception 'C11 FALLA: la aprobación fallida dejó estado incorrecto'; end if;
  perform public.admin_decide_moon_correction(rid4, false, 'Se rechaza por cambio de valor');
  raise notice 'C11 OK: aprobación con valor obsoleto se rechaza sin aplicar cambios';

  -- Guardia de escritura y privilegios
  perform pg_temp.expect_err(format('update public.levels set moon_value = 9 where id = %s', L1), '%permission denied%');
  reset role;
  begin
    update public.levels set moon_value = 9 where id = L1;
    raise exception 'SE_ESPERABA_ERROR guardia';
  exception when raise_exception then
    if sqlerrm like 'SE_ESPERABA_ERROR%' then raise; end if;
    if sqlerrm not like '%solo cambia por asignación%' then raise exception 'C12 FALLA: mensaje de la guardia: %', sqlerrm; end if;
  end;
  execute 'set local role authenticated';
  raise notice 'C12 OK: moon_value no se escribe directamente (privilegios y guardia)';

  -- Historial: admin lo ve; no administrador no ve nada (RLS)
  perform pg_temp.as_user(A);
  select count(*) into n from public.moon_corrections;
  if n < 4 then raise exception 'C13 FALLA: historial incompleto para admin (%)', n; end if;
  perform pg_temp.as_user(D);
  select count(*) into n from public.moon_corrections;
  if n <> 0 then raise exception 'C13 FALLA: no administrador ve % correcciones', n; end if;
  select count(*) into n from public.moon_value_audit;
  if n <> 0 then raise exception 'C13 FALLA: no administrador ve % auditorías', n; end if;
  perform pg_temp.as_user(B);
  select count(*) into n from public.moon_value_audit where correction_id = rid1;
  if n <> 1 then raise exception 'C13 FALLA: auditoría de la corrección no consultable (%)', n; end if;
  raise notice 'C13 OK: historial y auditoría visibles solo para administradores';

  -- Preservación: solo cambió el nivel corregido; puntos totales intactos
  reset role;  -- las tablas temporales de referencia son del propietario
  select count(*) into n from t_pre b join public.levels l using (id)
   where b.id <> L1 and b.moon_value is distinct from l.moon_value;
  if n <> 0 then raise exception 'C14 FALLA: % valores ajenos cambiaron', n; end if;
  -- Tras la aprobación (new1) la prueba aplicó el cambio simulado de C11 (new1 + 1): ese es el valor final esperado
  select moon_value into v from public.levels where id = L1;
  if v <> new1 + 1 then raise exception 'C14 FALLA: valor final de L1 (%)', v; end if;
  select round(sum((public._player_standing(p)).points), 2) into pts_after
    from (select distinct player_lc as p from public.records) x;
  if pts_after <> (select pts from t_pre_pts) then raise exception 'C14 FALLA: puntos cambiaron (% → %)', (select pts from t_pre_pts), pts_after; end if;
  raise notice 'C14 OK: solo cambia el nivel corregido; puntos totales intactos';
end $$;

rollback;
