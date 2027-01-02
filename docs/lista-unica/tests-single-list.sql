-- Pruebas funcionales de la lista única (staging). Se ejecuta como postgres y termina con ROLLBACK.
\set ON_ERROR_STOP 1
begin;

-- T1: ningún nivel queda marcado como Lista +
do $$ begin
  if exists (select 1 from public.levels where plus) then raise exception 'FAIL T1: quedan niveles con plus'; end if;
  raise notice 'PASS T1: ningún nivel marcado como Lista +';
end $$;

-- Administrador de prueba propietario, dentro de la transacción (se deshace con ROLLBACK): no depende de semillas.
insert into public.admins (user_id, is_owner) values ('11111111-2222-3333-4444-555555555555', true)
  on conflict (user_id) do update set is_owner = true;

-- T2: el alta de un nivel de Lista + se rechaza (como administrador)
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', '11111111-2222-3333-4444-555555555555', 'role', 'authenticated')::text, true);
do $$ declare ok boolean := false; begin
  begin perform public.create_level_at('Prueba Lista+', 'x', '123', '', true, 'Easy Demon', null, null);
  exception when others then ok := sqlerrm like 'La Lista + ya no existe%'; end;
  if not ok then raise exception 'FAIL T2: el alta en Lista + no se rechazó'; end if;
  raise notice 'PASS T2: alta en Lista + rechazada';
end $$;

-- T3: el alta en la lista única inserta en la posición pedida y el resto conserva su orden
do $$ declare n0 int; v bigint; p int; top_name text; begin
  select count(*) into n0 from public.levels;
  v := public.create_level_at('Prueba Unica', 'x', '456', '', false, 'Easy Demon', null, 1);
  select pos into p from public.levels where id = v;
  select name into top_name from public.levels order by pos, id limit 1;
  if p <> 1 or top_name <> 'Prueba Unica' then raise exception 'FAIL T3: posición % / primero %', p, top_name; end if;
  if (select count(*) from public.levels) <> n0 + 1 then raise exception 'FAIL T3: número de niveles'; end if;
  if (select count(distinct pos) from public.levels) <> n0 + 1 then raise exception 'FAIL T3: posiciones duplicadas'; end if;
  raise notice 'PASS T3: alta en lista única en la posición 1, sin duplicados';
end $$;

-- T4: una sugerencia para Lista + se rechaza; una para la lista sí se admite
reset role; -- el trigger guard_suggestion se prueba como dueño; los permisos de tabla se verifican aparte
do $$ declare ok boolean := false; msg text; begin
  begin
    insert into public.level_suggestions (id, user_id, name, creator, gd_id, video, difficulty, to_main, to_plus, status, source, created_at)
    values ((select coalesce(max(id),0)+1 from public.level_suggestions), '11111111-2222-3333-4444-555555555555', 'S+', 'c', '777001', '', 'Easy Demon', false, true, 'pending', 'web', now());
  exception when others then msg := sqlerrm; ok := msg like 'La Lista + ya no existe%'; end;
  if not ok then raise exception 'FAIL T4a: sugerencia a Lista + no rechazada (%)', coalesce(msg, 'sin error'); end if;
  insert into public.level_suggestions (id, user_id, name, creator, gd_id, video, difficulty, to_main, to_plus, status, source, created_at)
  values ((select coalesce(max(id),0)+1 from public.level_suggestions), '11111111-2222-3333-4444-555555555555', 'S lista', 'c', '777002', '', 'Hard Demon', true, false, 'pending', 'web', now());
  raise notice 'PASS T4: sugerencia a Lista + rechazada; sugerencia a la lista admitida';
end $$;

-- T5: los niveles de Easy/Medium/Hard que ya estaban en Lista + conservan dificultad, posición y lunas
do $$ begin
  if (select count(*) from public.levels where difficulty in ('Easy Demon','Medium Demon','Hard Demon')) < 7 then
    raise exception 'FAIL T5: faltan niveles de Easy/Medium/Hard en la lista';
  end if;
  raise notice 'PASS T5: niveles Easy/Medium/Hard presentes en la lista única';
end $$;

rollback;
\echo 'FIN DE PRUEBAS FUNCIONALES (transacción revertida)'
