-- Prueba de staging para gddl_apply_run. Todo ocurre dentro de una transacción que termina en ROLLBACK.
-- Ejecutar SOLO en staging (zcl_lu). Nunca en producción.
\set ON_ERROR_STOP 1
begin;
select set_config('request.jwt.claims', json_build_object('sub','11111111-1111-1111-1111-111111111111')::text, true);
insert into public.admins (user_id) values ('11111111-1111-1111-1111-111111111111') on conflict do nothing;

-- Niveles reales del staging: dos Easy/Hard/Insane con puesto, distintos del resto
create temp table t_pick as
  select id, pos, difficulty, gd_id,
         case row_number() over (order by pos) when 1 then 9 when 2 then 5 else 7 end as rating
  from public.levels
  where difficulty in ('Easy Demon','Medium Demon','Hard Demon','Insane Demon') and aredl_pos is null
  order by pos limit 3;

-- Payload de prueba: rating 9 para el primero, 5 para el segundo, 7 para el tercero (FIXTURES)
create temp table t_payload as
select jsonb_build_object(
  'expected_pos', (select jsonb_object_agg(id::text, pos) from t_pick),
  'order_ids', (select jsonb_agg(id order by rating desc, pos asc) from t_pick),
  'catalog', jsonb_build_array(jsonb_build_object('id',14,'name','Timings','description',null,'ordering',null)),
  'updates', (select jsonb_agg(jsonb_build_object(
      'id', id, 'gddl_status','ok', 'gddl_rating', rating,
      'gddl_tier', 9, 'gddl_name','FIXTURE '||id, 'gddl_showcase', null, 'gddl_description','FIXTURE',
      'tags', jsonb_build_array(jsonb_build_object('tag_id',14,'react_count',683,'rep_rank',1)))) from t_pick)
) as p;

insert into public.gddl_sync_runs (created_by, payload) select '11111111-1111-1111-1111-111111111111', p from t_payload
returning id as run_ok \gset

create temp table t_before as select id, pos, difficulty, name, creator, video, score_pos from public.levels;

create temp table t_runs (k text, id bigint);
insert into t_runs values ('ok', :run_ok);

-- 1. Aplicación correcta
create temp table t_moon_pre as select id, moon_value from public.levels;
select public.gddl_apply_run((select id from t_runs where k='ok')) as resultado;
do $$ begin
  if exists (select 1 from t_moon_pre b join public.levels l using (id) where b.moon_value is distinct from l.moon_value)
    then raise exception 'FALLA: gddl_apply_run cambió moon_value'; end if;
  raise notice 'OK: gddl_apply_run no cambia moon_value';
end $$;

-- 2. Datos GDDL escritos; difficulty, name, creator, video NO cambian
do $$ begin
  assert (select count(*) from public.levels l join t_before b using (id)
          where l.difficulty <> b.difficulty or l.name <> b.name or l.creator <> b.creator or l.video <> b.video
             ) = 0, 'Se alteraron campos protegidos';
  -- score_pos sigue al puesto: solo puede cambiar en niveles cuyo puesto cambió (efecto esperado de reordenar Insane)
  assert (select count(*) from public.levels l join t_before b using (id)
          where l.score_pos is distinct from b.score_pos and l.pos = b.pos) = 0, 'score_pos cambió sin moverse el nivel';
  assert (select count(*) from public.levels where gddl_synced_at is not null) = 3, 'No se escribieron los 3 niveles';
  assert (select count(*) from public.level_gddl_tags) = 3, 'Tags no guardados';
  assert (select count(*) from public.levels where gddl_rating is not null) = 3, 'Rating no guardado';
end $$;
select 'OK: campos protegidos intactos; GDDL escrito; tags guardados' as check_1;

-- 3. Permutación de puestos: mismo conjunto de puestos antes y después
do $$ begin
  assert (select array_agg(pos order by pos) from public.levels where id in (select id from t_pick))
       = (select array_agg(pos order by pos) from t_before where id in (select id from t_pick)), 'Puestos no son permutación';
end $$;
select 'OK: puestos del pool son una permutación (sin huecos ni duplicados)' as check_2;

-- 4. Vista previa ya aplicada no puede volver a aplicarse
do $$ begin
  begin perform public.gddl_apply_run((select id from t_runs where k='ok')); raise exception 'NO_DEBERIA_APLICAR';
  exception when others then assert sqlerrm like '%no aplicable%', 'Error inesperado: '||sqlerrm; end;
end $$;
select 'OK: vista previa aplicada no se reaplica' as check_3;

-- 5. Cambio de puestos desde la vista previa => rechazo (atómico, sin cambios parciales)
insert into public.gddl_sync_runs (created_by, payload) select '11111111-1111-1111-1111-111111111111', p from t_payload returning id as run_stale \gset
insert into t_runs values ('stale', :run_stale);
update public.levels set pos = pos where id in (select id from t_pick);
do $$ begin
  update public.levels set pos = pos + 1000 where id = (select id from t_pick order by pos limit 1);
  begin perform public.gddl_apply_run((select id from t_runs where k='stale')); raise exception 'NO_DEBERIA_APLICAR';
  exception when others then assert sqlerrm like '%cambió desde la vista previa%', 'Error inesperado: '||sqlerrm; end;
end $$;
select 'OK: lista cambiada desde la vista previa => rechazo' as check_4;

-- 6. Sin administrador => rechazo
select set_config('request.jwt.claims', json_build_object('sub','22222222-2222-2222-2222-222222222222')::text, true);
do $$ begin
  begin perform public.gddl_apply_run((select id from t_runs where k='stale')); raise exception 'NO_DEBERIA_APLICAR';
  exception when others then assert sqlerrm like '%Solo administradores%', 'Error inesperado: '||sqlerrm; end;
end $$;
select 'OK: no administrador => rechazo' as check_5;

rollback;
select 'ROLLBACK: staging sin cambios' as fin;
