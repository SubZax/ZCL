-- Pruebas de moon_value en staging. Todo ocurre en una transacción que termina en ROLLBACK.
-- Ejecutar SOLO en staging (zcl_lu). Nunca en producción.
-- Uso: psql -h /tmp/pgfase0 -p 55432 -d zcl_lu -X -v ON_ERROR_STOP=1 -f test_moon_value_staging.sql
\set ON_ERROR_STOP 1
begin;

create temp table t_before as
  select id, moon_value, pos, difficulty from public.levels;
create temp table t_tot as
  select sum(public._level_moons(id)) as total from public.levels;

-- Administrador de prueba: se crea dentro de la transacción (se deshace con ROLLBACK), como propietario.
-- No depende de usuarios de semilla: el snapshot de producción no contiene ese id.
insert into public.admins (user_id, is_owner) values ('11111111-2222-3333-4444-555555555555', true)
  on conflict (user_id) do update set is_owner = true;
select set_config('request.jwt.claims', json_build_object('sub','11111111-2222-3333-4444-555555555555')::text, true);

do $$
declare
  v_total_before int; v_total_after int; v_n int; v_bad int; v_id bigint; v_pos int; v_val int;
  v_mid bigint; v_ins bigint; v_ok boolean; v_msg text; v_audit int; v_moves int;
  v_insane bigint; v_emh bigint;
begin
  select total into v_total_before from t_tot;

  -- T1: la referencia se conserva. El total depende de los datos (snapshot de producción vigente), así que se valida
  -- que exista y que cada E/M/H tenga valor; la preservación exacta frente a antes de la migración la cubre run-moon-value.sh.
  if v_total_before is null or v_total_before <= 0 then raise exception 'T1 FALLA: total inicial %', v_total_before; end if;
  if exists (select 1 from public.levels where difficulty in ('Easy Demon','Medium Demon','Hard Demon') and moon_value is null) then
    raise exception 'T1 FALLA: hay niveles E/M/H sin valor de lunas';
  end if;
  select count(*) into v_bad from t_before b join public.levels l using (id)
   where b.moon_value is distinct from l.moon_value;
  if v_bad <> 0 then raise exception 'T1 FALLA: % valores cambiaron', v_bad; end if;
  raise notice 'T1 OK: total de lunas % y todos los E/M/H con valor fijo', v_total_before;

  -- T2: mover niveles E/M/H no cambia ningún moon_value
  select id into v_mid from public.levels where difficulty in ('Easy Demon','Medium Demon','Hard Demon') order by pos limit 1;
  select pos into v_pos from public.levels where id = v_mid;
  perform public.move_level_at(v_mid, 1);                      -- el de arriba del todo
  select count(*) into v_bad from t_before b join public.levels l using (id)
   where b.moon_value is distinct from l.moon_value;
  if v_bad <> 0 then raise exception 'T2 FALLA: mover cambió % valores', v_bad; end if;
  if (select sum(public._level_moons(id)) from public.levels) <> (select total from t_tot) then raise exception 'T2 FALLA: total distinto del total de referencia'; end if;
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

  -- T7: la guardia impide escribir moon_value fuera de asignación o corrección aprobada
  v_ok := true;
  begin
    update public.levels set moon_value = 5 where id = v_mid;
    v_ok := false;
  exception when raise_exception then
    v_ok := true;
  end;
  if not v_ok then raise exception 'T7 FALLA: la guardia permitió escribir moon_value'; end if;
  raise notice 'T7 OK: guardia de escritura activa (solo asignación o corrección aprobada)';

  -- T8: ningún valor ajeno cambia en toda la prueba salvo el nivel nuevo
  select count(*) into v_bad from t_pre5 b join public.levels l using (id)
   where b.moon_value is distinct from l.moon_value;
  if v_bad <> 0 then raise exception 'T8 FALLA: % valores cambiaron', v_bad; end if;
  raise notice 'T8 OK: ningún valor existente cambió';
end $$;

rollback;
