-- Pruebas de avisos y puntuación sobre el STAGING LOCAL (funciones reales de producción + fase2 aplicada).
-- Se ejecutan como el rol authenticated con JWT de administrador. Todo se revierte al final (ROLLBACK).
\set ON_ERROR_STOP 1
begin;

-- helpers (solo existen dentro de esta transacción)
create or replace function public._t_last_embed() returns jsonb language sql stable as $$
  select body->'embeds'->0 from public.test_sent order by id desc limit 1 $$;
create or replace function public._t_field(e jsonb, nm text) returns text language sql immutable as $$
  select f->>'value' from jsonb_array_elements(coalesce(e->'fields', '[]'::jsonb)) f where f->>'name' = nm $$;
create or replace function public._t_ei_scores() returns text language sql stable as $$
  select coalesce(string_agg(id || ':' || score_pos, ',' order by id), '') from public.levels
  where difficulty in ('Extreme Demon', 'Insane Demon') $$;

select set_config('request.jwt.claims', '{"sub":"11111111-2222-3333-4444-555555555555","role":"authenticated"}', true);
set local role authenticated;

do $t$
declare
  e jsonb; v1 bigint; v2 bigint; vp bigint; r jsonb; s_pre int; s_now int; snap text;
  x_id bigint; x_name text; n150 text; n151 text; out_exp text; top_exp text; exp_pts text; fails int := 0;
begin
  -- T1: alta fácil en la principal (#1): sin puntos; no altera los puntos de Extreme/Insane
  snap := public._t_ei_scores();
  v1 := public.create_level_at('TEST-EASY-TOP', 'tester', '1', '', false, 'Easy Demon', null, 1);
  perform public.announce_level(v1);
  e := public._t_last_embed();
  if e->>'description' not like '**#1 · TEST-EASY-TOP%' then raise exception 'FAIL T1a: %', e->>'description'; end if;
  if public._t_field(e, 'Puntos') is not null then raise exception 'FAIL T1b: fácil principal con Puntos'; end if;
  if public._t_ei_scores() is distinct from snap then raise exception 'FAIL T1c: un nivel fácil cambió puntuaciones E/I'; end if;
  raise notice 'PASS T1: fácil en principal #1 sin puntos y sin cambiar puntuaciones E/I';

  -- T2: Extreme en #2 (posición unificada 2, puesto de puntuación 1): puntos según score_pos, no según #2
  v2 := public.create_level_at('TEST-EXT-2', 'tester', '2', '', false, 'Extreme Demon', 1000, 2);
  perform public.announce_level(v2);
  e := public._t_last_embed();
  select score_pos into s_now from public.levels where id = v2;
  if s_now <> 1 then raise exception 'FAIL T2a: score_pos esperado 1, real %', s_now; end if;
  if public._t_field(e, 'Puntos') is distinct from public._level_points(1)::text then
    raise exception 'FAIL T2b: Puntos % (esperado %)', public._t_field(e, 'Puntos'), public._level_points(1)::text; end if;
  if e->>'description' not like '**#2 · TEST-EXT-2%' then raise exception 'FAIL T2c: %', e->>'description'; end if;
  raise notice 'PASS T2: Extreme en #2 muestra 150 pts (puesto de puntuación 1), no el puesto unificado';

  -- T3: alta fácil en la Lista + (sin posición): lunas, sin puntos
  vp := public.create_level_at('TEST-PLUS-EASY', 'tester', '3', '', true, 'Easy Demon', null, null);
  perform public.announce_level(vp);
  e := public._t_last_embed();
  if public._t_field(e, 'Lunas') is distinct from '🌙 1' then raise exception 'FAIL T3a: Lunas %', public._t_field(e, 'Lunas'); end if;
  if public._t_field(e, 'Puntos') is not null then raise exception 'FAIL T3b: Lista + con Puntos'; end if;
  raise notice 'PASS T3: nivel de Lista + muestra lunas y no puntos';

  -- T4: mover Extreme de #2 a #30: puntos antes/después con puesto de puntuación
  s_pre := (select score_pos from public.levels where id = v2);
  r := public.move_level_at(v2, 30);
  perform public.announce_move(v2, (r->>'from')::int);
  e := public._t_last_embed();
  exp_pts := trim_scale(public._level_points(s_pre)) || ' → ' || trim_scale(public._level_points((select score_pos from public.levels where id = v2)));
  if public._t_field(e, 'Puntos') is distinct from exp_pts then raise exception 'FAIL T4a: Puntos % (esperado %)', public._t_field(e, 'Puntos'), exp_pts; end if;
  if e->>'description' not like '%baja del **#2** al **#' || (r->>'to') || '**%' then raise exception 'FAIL T4b: %', e->>'description'; end if;
  raise notice 'PASS T4: movimiento Extreme muestra "%" (puesto de puntuación antes %)', exp_pts, s_pre;

  -- T5: mover el fácil de la principal: sin puntos y sin cambiar puntuaciones E/I
  snap := public._t_ei_scores();
  r := public.move_level_at(v1, 5);
  perform public.announce_move(v1, (r->>'from')::int);
  e := public._t_last_embed();
  if public._t_field(e, 'Puntos') is not null then raise exception 'FAIL T5a: fácil movido con Puntos'; end if;
  if public._t_ei_scores() is distinct from snap then raise exception 'FAIL T5b: mover un fácil cambió puntuaciones E/I'; end if;
  raise notice 'PASS T5: mover un nivel fácil no muestra puntos ni altera puntuaciones E/I';

  -- T6: llenar hasta más de 150 Extreme/Insane para probar cruces del top 150
  for i in 1..50 loop
    perform public.create_level_at('TEST-BULK-' || i, '', '', '', false, 'Insane Demon', null, null);
  end loop;

  -- T6a: sale del top 150 al bajar (Extreme/Insane 150 -> final)
  select id, name into x_id, x_name from public.levels where score_pos = 150;
  select name into n151 from public.levels where score_pos = 151;
  r := public.move_level_at(x_id, 999);
  perform public.announce_move(x_id, (r->>'from')::int);
  e := public._t_last_embed();
  if e->>'description' not like '%📉 **' || x_name || '** sale del top 150%' then raise exception 'FAIL T6a-1: %', e->>'description'; end if;
  if e->>'description' not like '%📈 **' || n151 || '** entra al top 150%' then raise exception 'FAIL T6a-2: %', e->>'description'; end if;
  if public._t_field(e, 'Puntos') is distinct from trim_scale(public._level_points(150)) || ' → 0' then
    raise exception 'FAIL T6a-3: Puntos %', public._t_field(e, 'Puntos'); end if;
  raise notice 'PASS T6a: bajar fuera del top 150 avisa salida y entrada con el puesto de puntuación';

  -- T6b: entra al top 150 al subir (el mismo nivel vuelve a #1)
  select name into out_exp from public.levels where score_pos = 150;
  r := public.move_level_at(x_id, 1);
  perform public.announce_move(x_id, (r->>'from')::int);
  e := public._t_last_embed();
  if e->>'description' not like '%📈 **' || x_name || '** entra al top 150%' then raise exception 'FAIL T6b-1: %', e->>'description'; end if;
  if e->>'description' not like '%📉 **' || out_exp || '** sale del top 150%' then raise exception 'FAIL T6b-2: %', e->>'description'; end if;
  if public._t_field(e, 'Puntos') is distinct from '0 → ' || trim_scale(public._level_points(1)) then
    raise exception 'FAIL T6b-3: Puntos %', public._t_field(e, 'Puntos'); end if;
  if e->>'description' not like '%al **#1**%' then raise exception 'FAIL T6b-4: %', e->>'description'; end if;
  raise notice 'PASS T6b: subir al #1 avisa entrada al top 150 y salida correcta';

  -- T7: invariantes de puntuación tras todas las operaciones
  if exists (select 1 from public.levels l where l.difficulty in ('Extreme Demon', 'Insane Demon')
             and l.score_pos is distinct from (select count(*) from public.levels x
               where x.difficulty in ('Extreme Demon', 'Insane Demon') and (x.pos, x.id) <= (l.pos, l.id))) then
    raise exception 'FAIL T7a: score_pos no es ranking denso de E/I';
  end if;
  if exists (select 1 from public.levels where difficulty in ('Easy Demon', 'Medium Demon', 'Hard Demon') and score_pos is not null) then
    raise exception 'FAIL T7b: niveles de lunas con score_pos';
  end if;
  raise notice 'PASS T7: score_pos es ranking denso de Extreme/Insane; niveles de lunas sin score_pos';

  -- T8: set_level_order sigue disponible para admin (authenticated) y se mantiene la validación interna
  perform public.set_level_order((select array_agg(id order by pos, id) from public.levels));
  raise notice 'PASS T8: set_level_order sigue disponible para administradores autenticados';

  -- T9: no admin no puede usar las funciones
  perform set_config('request.jwt.claims', '{"sub":"99999999-0000-0000-0000-000000000000","role":"authenticated"}', true);
  begin
    perform public.create_level_at('TEST-NOADMIN', '', '', '', false, 'Extreme Demon', null, null);
    fails := fails + 1; raise notice 'FAIL T9a: no admin pudo crear';
  exception when others then
    if sqlerrm not like '%Solo administradores%' then fails := fails + 1; raise notice 'FAIL T9a: %', sqlerrm; end if;
  end;
  begin
    perform public.announce_level(v2);
    fails := fails + 1; raise notice 'FAIL T9b: no admin pudo anunciar';
  exception when others then
    if sqlerrm not like '%Solo administradores%' then fails := fails + 1; raise notice 'FAIL T9b: %', sqlerrm; end if;
  end;
  perform set_config('request.jwt.claims', '{"sub":"11111111-2222-3333-4444-555555555555","role":"authenticated"}', true);
  if fails = 0 then raise notice 'PASS T9: no admin rechazado en crear y anunciar'; end if;

  -- T10: alta de Medium en la lista principal: muestra lunas, sin puntos; puntuaciones E/I intactas
  snap := public._t_ei_scores();
  vp := public.create_level_at('TEST-MED-MAIN', '', '', '', false, 'Medium Demon', null, null);
  perform public.announce_level(vp);
  e := public._t_last_embed();
  if public._t_field(e, 'Lunas') is distinct from '🌙 2' then raise exception 'FAIL T10a: Lunas %', public._t_field(e, 'Lunas'); end if;
  if public._t_field(e, 'Dificultad') is distinct from 'Medium Demon' then raise exception 'FAIL T10b: Dificultad %', public._t_field(e, 'Dificultad'); end if;
  if public._t_field(e, 'Puntos') is not null then raise exception 'FAIL T10c: Medium de principal con Puntos'; end if;
  if public._t_ei_scores() is distinct from snap then raise exception 'FAIL T10d: cambió la puntuación E/I'; end if;
  raise notice 'PASS T10: alta Medium en principal muestra 🌙 2 y no muestra puntos';

  -- T11: movimiento de ese Medium: el aviso también muestra sus lunas
  r := public.move_level_at(vp, 2);
  perform public.announce_move(vp, (r->>'from')::int);
  e := public._t_last_embed();
  if public._t_field(e, 'Lunas') is distinct from '🌙 2' then raise exception 'FAIL T11a: Lunas %', public._t_field(e, 'Lunas'); end if;
  if public._t_field(e, 'Puntos') is not null then raise exception 'FAIL T11b: movimiento de Medium con Puntos'; end if;
  raise notice 'PASS T11: movimiento de Medium muestra 🌙 2 y no muestra puntos';

  -- T12: Lista + Hard, movimiento: el aviso muestra 🌙 3
  vp := public.create_level_at('TEST-PLUS-HARD', '', '', '', true, 'Hard Demon', null, null);
  r := public.move_level_at(vp, 1);
  perform public.announce_move(vp, (r->>'from')::int);
  e := public._t_last_embed();
  if public._t_field(e, 'Lunas') is distinct from '🌙 3' then raise exception 'FAIL T12a: Lunas %', public._t_field(e, 'Lunas'); end if;
  raise notice 'PASS T12: movimiento de Lista + Hard muestra 🌙 3';

  -- T13: Insane no muestra lunas (regresión)
  vp := public.create_level_at('TEST-INS-MAIN', '', '', '', false, 'Insane Demon', null, null);
  perform public.announce_level(vp);
  e := public._t_last_embed();
  if public._t_field(e, 'Lunas') is not null then raise exception 'FAIL T13: Insane con lunas'; end if;
  raise notice 'PASS T13: Insane no muestra lunas';

  if fails > 0 then raise exception 'FAIL: % comprobaciones de permisos', fails; end if;
end $t$;

rollback;
