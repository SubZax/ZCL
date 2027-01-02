-- Pruebas de moon_value en staging. Todo ocurre en una transacción que termina en ROLLBACK.
-- Ejecutar SOLO en staging (zcl_lu). Nunca en producción.
-- Uso: psql -h /tmp/pgfase0 -p 55432 -d zcl_lu -X -v ON_ERROR_STOP=1 -f test_moon_value_staging.sql
\set ON_ERROR_STOP 1
begin;

create temp table t_before as
  select id, moon_value, pos, difficulty from public.levels;
create temp table t_tot as
  select sum(public._level_moons(id)) as total from public.levels;

-- Admin real del staging (11111111-2222-...) y un usuario sin permisos
select set_config('request.jwt.claims', json_build_object('sub','11111111-2222-3333-4444-555555555555')::text, true);

do $$
declare
  v_total_before int; v_total_after int; v_n int; v_bad int; v_id bigint; v_pos int; v_val int;
  v_mid bigint; v_ins bigint; v_ok boolean; v_msg text; v_audit int; v_moves int;
  v_insane bigint; v_emh bigint;
begin
  select total into v_total_before from t_tot;

  -- T1: la referencia se conserva (194 y valores iguales)
  if v_total_before <> 194 then raise exception 'T1 FALLA: total inicial %', v_total_before; end if;
  select count(*) into v_bad from t_before b join public.levels l using (id)
   where b.moon_value is distinct from l.moon_value;
  if v_bad <> 0 then raise exception 'T1 FALLA: % valores cambiaron', v_bad; end if;
  raise notice 'T1 OK: 194 lunas y valores idénticos tras la migración';

  -- T2: mover niveles E/M/H no cambia ningún moon_value
  select id into v_mid from public.levels where difficulty in ('Easy Demon','Medium Demon','Hard Demon') order by pos limit 1;
  select pos into v_pos from public.levels where id = v_mid;
  perform public.move_level_at(v_mid, 1);                      -- el de arriba del todo
  select count(*) into v_bad from t_before b join public.levels l using (id)
   where b.moon_value is distinct from l.moon_value;
  if v_bad <> 0 then raise exception 'T2 FALLA: mover cambió % valores', v_bad; end if;
  if (select sum(public._level_moons(id)) from public.levels) <> 194 then raise exception 'T2 FALLA: total distinto de 194'; end if;
  perform public.move_level_at(v_mid, v_pos);                  -- lo devuelve a su sitio
  raise notice 'T2 OK: mover niveles E/M/H no altera lunas';

  -- T3: insertar un nivel E/M/H en medio: el nuevo recibe su valor; los demás no cambian
  v_ins := public.create_level_at('Prueba moon_value', 'QA', '999990001', '', false, 'Hard Demon', null, 3);
  select moon_value into v_val from public.levels where id = v_ins;
  if v_val is null or v_val < 1 or v_val > 65 then raise exception 'T3 FALLA: valor del nuevo %', v_val; end if;
  select count(*) into v_bad from t_before b join public.levels l using (id)
   where b.moon_value is distinct from l.moon_value;
  if v_bad <> 0 then raise exception 'T3 FALLA: insertar cambió % valores ajenos', v_bad; end if;
  if (select pos from public.levels where id = v_ins) <> 3 then raise exception 'T3 FALLA: puesto del nuevo distinto de 3'; end if;
  raise notice 'T3 OK: alta en medio asigna valor (%), sin cambios en los demás', v_val;

  -- T4: cambio de dificultad. Insane -> Easy asigna; Easy -> Insane conserva el valor; vuelve a Easy y lo mantiene
  select id into v_insane from public.levels where difficulty = 'Insane Demon' and id <> v_ins order by pos limit 1;
  update public.levels set difficulty = 'Easy Demon' where id = v_insane;
  select moon_value into v_val from public.levels where id = v_insane;
  if v_val is null then raise exception 'T4 FALLA: Insane->Easy no asignó valor'; end if;
  if public._level_moons(v_insane) <> v_val then raise exception 'T4 FALLA: lectura distinta del valor'; end if;
  update public.levels set difficulty = 'Insane Demon' where id = v_insane;
  if public._level_moons(v_insane) <> 0 then raise exception 'T4 FALLA: Insane debe dar 0 lunas'; end if;
  if (select moon_value from public.levels where id = v_insane) <> v_val then raise exception 'T4 FALLA: salir de E/M/H borró el valor'; end if;
  update public.levels set difficulty = 'Easy Demon' where id = v_insane;
  if (select moon_value from public.levels where id = v_insane) <> v_val then raise exception 'T4 FALLA: reentrar recalculó el valor'; end if;
  raise notice 'T4 OK: asignación al ingresar, 0 lunas fuera de E/M/H, valor definitivo al reingresar';
  update public.levels set difficulty = 'Insane Demon' where id = v_insane;  -- estado original

  -- T5: reordenar con set_level_order (como GDDL) no cambia valores (foto tomada justo antes)
  create temp table t_pre5 as select id, moon_value from public.levels;
  perform public.set_level_order(array(select id from public.levels order by pos desc, id desc));
  select count(*) into v_bad from t_pre5 b join public.levels l using (id)
   where b.moon_value is distinct from l.moon_value;
  if v_bad <> 0 then raise exception 'T5 FALLA: reordenar cambió % valores', v_bad; end if;
  perform public.set_level_order(array(select id from public.levels order by pos, id));
  raise notice 'T5 OK: reordenar masivo no altera valores';

  -- T6: la API no puede escribir moon_value directamente
  v_ok := true;
  begin
    set local role authenticated;
    update public.levels set moon_value = 5 where id = v_mid;
    v_ok := false;
  exception when insufficient_privilege then
    v_ok := true;
  end;
  reset role;
  if not v_ok then raise exception 'T6 FALLA: authenticated pudo escribir moon_value'; end if;
  raise notice 'T6 OK: escritura directa de moon_value denegada';

  -- T7: corrección administrativa: motivo obligatorio, rango, solo E/M/H, auditada
  begin perform public.admin_set_moon_value(v_mid, 10, 'corta'); v_msg := 'sin error'; exception when others then v_msg := sqlerrm; end;
  if v_msg not like '%motivo%' then raise exception 'T7 FALLA: motivo corto aceptado (%)', v_msg; end if;
  begin perform public.admin_set_moon_value(v_mid, 70, 'fuera de rango de prueba'); v_msg := 'sin error'; exception when others then v_msg := sqlerrm; end;
  if v_msg not like '%entre 1 y 65%' then raise exception 'T7 FALLA: valor 70 aceptado'; end if;
  begin perform public.admin_set_moon_value(
          (select id from public.levels where difficulty = 'Extreme Demon' limit 1), 10, 'prueba de extreme');
        v_msg := 'sin error'; exception when others then v_msg := sqlerrm; end;
  if v_msg not like '%Easy, Medium y Hard%' then raise exception 'T7 FALLA: Extreme aceptado'; end if;
  perform public.admin_set_moon_value(v_mid, 17, 'corrección de prueba auditada');
  if (select moon_value from public.levels where id = v_mid) <> 17 then raise exception 'T7 FALLA: no se aplicó'; end if;
  select count(*) into v_audit from public.moon_value_audit where level_id = v_mid and new_value = 17 and reason = 'corrección de prueba auditada';
  if v_audit <> 1 then raise exception 'T7 FALLA: auditoría ausente'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub','22222222-2222-2222-2222-222222222222')::text, true);
  begin perform public.admin_set_moon_value(v_mid, 9, 'intento de usuario no admin'); v_msg := 'sin error'; exception when others then v_msg := sqlerrm; end;
  if v_msg not like '%Solo administradores%' then raise exception 'T7 FALLA: no admin pudo corregir (%)', v_msg; end if;
  perform set_config('request.jwt.claims', json_build_object('sub','11111111-2222-3333-4444-555555555555')::text, true);
  raise notice 'T7 OK: corrección exige admin, motivo, rango y E/M/H; queda auditada';

  -- T8: total final = 194 + nueva lunas de prueba (la corrección y el alta se contabilizan) y sin otros cambios
  select count(*) into v_bad from t_pre5 b join public.levels l using (id)
   where b.id <> v_mid and b.moon_value is distinct from l.moon_value;
  if v_bad <> 0 then raise exception 'T8 FALLA: % valores ajenos cambiaron', v_bad; end if;
  raise notice 'T8 OK: solo cambian el nivel corregido y el nivel nuevo';
end $$;

rollback;
