-- Línea base de regresión: puntos y lunas por jugador (misma fórmula que el cliente) y hashes de diseño.
-- Solo lectura. Se ejecuta igual en staging y en producción para comparar antes y después.
with totals as (
  select lower(trim(r.player)) as player,
         count(*) filter (where r.percent = 100) as completed,
         sum(case when r.percent = 100 then public._level_points(l.score_pos) else 0 end) as pts,
         sum(case when r.percent = 100 then coalesce(case l.difficulty when 'Easy Demon' then 1 when 'Medium Demon' then 2 when 'Hard Demon' then 3 end, 0) else 0 end) as moons
  from public.records r join public.levels l on l.id = r.level_id
  group by 1)
select json_build_object(
  'players', (select count(*) from totals),
  'totals_md5', (select md5(string_agg(player||'|'||completed||'|'||pts||'|'||moons, E'\n' order by player collate "C")) from totals),
  'total_pts', (select sum(pts) from totals),
  'total_moons', (select sum(moons) from totals),
  'levels_layout_md5', (select md5(string_agg(id||'|'||pos||'|'||coalesce(score_pos::text,'-')||'|'||coalesce(difficulty,'-'), E'\n' order by id)) from public.levels),
  'records_md5', (select md5(string_agg(concat_ws('|', r.id, r.level_id, r.player, r.player_lc, r.user_id, r.percent, r.video, to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), E'\n' order by r.id)) from public.records r)
) as baseline;
