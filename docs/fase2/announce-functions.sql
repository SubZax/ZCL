-- Fase 2: avisos de Discord con numeración unificada y puntos del sistema real.
-- Puntos solo para Extreme e Insane (score_pos). Easy/Medium/Hard de la lista principal dan lunas, no puntos.
-- Sustituye por completo announce_level y announce_move. Mantiene el mismo formato de mensaje salvo los puntos.

create or replace function public.announce_level(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare
  l record; n int; site text; vid text; fields jsonb; descr text;
  down_name text; out_name text; moons int; pts numeric;
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  select * into l from public.levels where id = p_id;
  if not found then return; end if;

  -- posición unificada: lista principal primero y después Lista + (misma numeración que la web)
  select count(*) into n from public.levels x where (x.pos, x.id) <= (l.pos, l.id);
  -- el nivel que estaba en esa posición ahora está justo debajo
  select x.name into down_name from public.levels x
    where (x.pos, x.id) > (l.pos, l.id) order by x.pos, x.id limit 1;
  -- puntos: solo Extreme e Insane, ordenados por score_pos. Si el nuevo entra en el top 150 de puntuación,
  -- el que queda en el puesto 151 de puntuación sale del top
  if l.difficulty in ('Extreme Demon', 'Insane Demon') and l.score_pos <= 150 then
    select x.name into out_name from public.levels x
      where x.difficulty in ('Extreme Demon', 'Insane Demon') order by x.pos, x.id offset 150 limit 1;
  end if;

  select value into site from public.app_config where key = 'site_url';
  vid := substring(l.video from '(?:v=|youtu\.be/|embed/)([A-Za-z0-9_-]{11})');

  descr := '**#' || n || ' · ' || l.name || '**' || case when coalesce(l.creator, '') <> '' then ' por ' || l.creator else '' end;
  if down_name is not null then
    descr := descr || E'\n⬇️ **' || down_name || '** baja al **#' || (n + 1) || '**';
  end if;
  if out_name is not null then
    descr := descr || E'\n📉 **' || out_name || '** sale del top 150 y deja de dar puntos';
  end if;

  fields := jsonb_build_array(
    jsonb_build_object('name', 'Posición', 'value', '#' || n, 'inline', true),
    jsonb_build_object('name', 'ID', 'value', coalesce(nullif(l.gd_id, ''), '—'), 'inline', true));
  -- lunas: Easy 1, Medium 2, Hard 3 (lista principal y Lista +)
  moons := case l.difficulty when 'Easy Demon' then 1 when 'Medium Demon' then 2 when 'Hard Demon' then 3 else 0 end;
  if l.plus or moons > 0 then
    fields := fields || jsonb_build_array(
      jsonb_build_object('name', 'Dificultad', 'value', coalesce(l.difficulty, '—'), 'inline', true),
      jsonb_build_object('name', 'Lunas', 'value', '🌙 ' || moons, 'inline', true));
  end if;
  -- puntos: solo Extreme e Insane de la lista principal, con su puesto de puntuación (score_pos)
  if not l.plus and l.difficulty in ('Extreme Demon', 'Insane Demon') and l.score_pos between 1 and 150 then
    -- misma fórmula que la web, aplicada al puesto de puntuación (score_pos)
    pts := public._level_points(l.score_pos);
    fields := fields || jsonb_build_array(jsonb_build_object('name', 'Puntos', 'value', pts::text, 'inline', true));
  end if;

  perform public._discord_send(jsonb_build_object('embeds', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'title', case when l.plus then '🌙 Nuevo nivel en la Lista +' else '🏆 Nuevo nivel en la Lista' end,
    'description', descr,
    'color', case when l.plus then 10181046 else 16761390 end,
    'url', case when site is not null then site || '#/level/' || l.id end,
    'image', case when vid is not null then jsonb_build_object('url', 'https://img.youtube.com/vi/' || vid || '/mqdefault.jpg') end,
    'fields', fields)))));
end $$;

create or replace function public.announce_move(p_id bigint, p_from integer)
returns void language plpgsql security definer set search_path = public as $$
declare
  l record; n int; other_name text; cnt int; site text; vid text; descr text; fields jsonb;
  top_name text; ks int; s_old int; s_new int; pts_old numeric; pts_new numeric; moons int;
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  select * into l from public.levels where id = p_id;
  if not found then return; end if;
  -- puesto actual en la numeración unificada (misma que la web)
  select count(*) into n from public.levels x where (x.pos, x.id) <= (l.pos, l.id);
  if p_from is null or n = p_from then return; end if;

  if n < p_from then
    -- subió: el nivel que estaba en ese puesto queda justo debajo
    select x.name into other_name from public.levels x
      where (x.pos, x.id) > (l.pos, l.id) order by x.pos, x.id limit 1;
    descr := '⬆️ **' || l.name || '** sube del **#' || p_from || '** al **#' || n || '**';
    if other_name is not null then descr := descr || E'\n⬇️ **' || other_name || '** baja al **#' || (n + 1) || '**'; end if;
    cnt := p_from - n - 1;
    if cnt > 0 then descr := descr || E'\n↕️ ' || cnt || case when cnt = 1 then ' nivel más baja' else ' niveles más bajan' end || ' un puesto'; end if;
  else
    -- bajó: el nivel que estaba en ese puesto queda justo encima
    select x.name into other_name from public.levels x
      where (x.pos, x.id) < (l.pos, l.id) order by x.pos desc, x.id desc limit 1;
    descr := '⬇️ **' || l.name || '** baja del **#' || p_from || '** al **#' || n || '**';
    if other_name is not null then descr := descr || E'\n⬆️ **' || other_name || '** sube al **#' || (n - 1) || '**'; end if;
    cnt := n - p_from - 1;
    if cnt > 0 then descr := descr || E'\n↕️ ' || cnt || case when cnt = 1 then ' nivel más sube' else ' niveles más suben' end || ' un puesto'; end if;
  end if;

  fields := jsonb_build_array(
    jsonb_build_object('name', 'Antes', 'value', '#' || p_from, 'inline', true),
    jsonb_build_object('name', 'Ahora', 'value', '#' || n, 'inline', true));

  -- puntos: solo Extreme e Insane, con su puesto de puntuación antes y después del movimiento
  if l.difficulty in ('Extreme Demon', 'Insane Demon') then
    s_new := l.score_pos;
    -- antes del movimiento, los demás niveles conservaban su orden: los E/I que estaban por delante
    -- son los de los primeros (p_from - 1) puestos de la numeración unificada, sin contar este nivel
    select count(*) into ks from (
      select x.difficulty from public.levels x where x.id <> l.id
      order by x.pos, x.id limit greatest(p_from - 1, 0)
    ) s where s.difficulty in ('Extreme Demon', 'Insane Demon');
    s_old := ks + 1;
    pts_old := public._level_points(s_old);
    pts_new := public._level_points(s_new);
    fields := fields || jsonb_build_array(jsonb_build_object('name', 'Puntos', 'value', trim_scale(pts_old) || ' → ' || trim_scale(pts_new), 'inline', true));
    if s_old <= 150 and s_new > 150 then
      select x.name into top_name from public.levels x
        where x.difficulty in ('Extreme Demon', 'Insane Demon') order by x.pos, x.id offset 149 limit 1;
      descr := descr || E'\n📉 **' || l.name || '** sale del top 150 y deja de dar puntos';
      if top_name is not null then descr := descr || E'\n📈 **' || top_name || '** entra al top 150'; end if;
    elsif s_old > 150 and s_new <= 150 then
      select x.name into top_name from public.levels x
        where x.difficulty in ('Extreme Demon', 'Insane Demon') order by x.pos, x.id offset 150 limit 1;
      descr := descr || E'\n📈 **' || l.name || '** entra al top 150';
      if top_name is not null then descr := descr || E'\n📉 **' || top_name || '** sale del top 150 y deja de dar puntos'; end if;
    end if;
  end if;

  -- lunas del nivel (Easy 1, Medium 2, Hard 3), en cualquiera de las dos listas; no afectan a los puntos
  moons := case l.difficulty when 'Easy Demon' then 1 when 'Medium Demon' then 2 when 'Hard Demon' then 3 else 0 end;
  if moons > 0 then
    fields := fields || jsonb_build_array(jsonb_build_object('name', 'Lunas', 'value', '🌙 ' || moons, 'inline', true));
  end if;

  select value into site from public.app_config where key = 'site_url';
  vid := substring(l.video from '(?:v=|youtu\.be/|embed/)([A-Za-z0-9_-]{11})');

  perform public._discord_send(jsonb_build_object('embeds', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'title', case when l.plus then '🔀 Cambio de posición en la Lista +' else '🔀 Cambio de posición en la Lista' end,
    'description', descr,
    'color', case when n < p_from then 5763719 else 15548997 end,
    'url', case when site is not null then site || '#/level/' || l.id end,
    'thumbnail', case when vid is not null then jsonb_build_object('url', 'https://img.youtube.com/vi/' || vid || '/mqdefault.jpg') end,
    'fields', fields)))));
end $$;
