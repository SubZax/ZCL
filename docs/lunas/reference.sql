-- Referencia de recompensas y datos protegidos (solo lectura)
select 'total_moons|' || coalesce(sum(public._level_moons(id)),0) from public.levels;
select 'total_points|' || coalesce(round(sum((public._player_standing(p)).points),2),0)
  from (select distinct player_lc as p from public.records) x;
select 'standing|' || p || '|' || coalesce((s).rank::text,'-') || '|' || coalesce((s).points::text,'0') || '|' || coalesce((s).moons::text,'0')
  from (select player_lc as p, public._player_standing(player_lc) as s from (select distinct player_lc from public.records) d) z order by p;
select 'records_md5|' || md5(coalesce(string_agg(r::text, '|' order by r.id), '')) from public.records r;
select 'levels_md5|' || md5(coalesce(string_agg(concat_ws('|', id, name, creator, gd_id, video, pos, plus, difficulty, aredl_pos, score_pos), ',' order by id), '')) from public.levels;
select 'count_levels|' || count(*) from public.levels;
