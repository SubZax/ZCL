-- Definiciones de producción (copia literal, solo lectura en producción) de las funciones que Fase 2 sustituye
-- o de las que depende. Se verifican con md5 normalizado (sin \r) frente a producción antes de usarlas.

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ select exists (select 1 from public.admins where user_id = auth.uid()) $function$;

CREATE OR REPLACE FUNCTION public._level_points(n bigint)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case when n between 1 and 150
    then round((25 + 125 * power((150 - n) / 149.0, 1.5))::numeric, 2) else 0 end
$function$;

CREATE OR REPLACE FUNCTION public._discord_send(payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare wh text; tk text; ch text; site text;
begin
  select value into wh from public.app_config where key = 'discord_webhook';
  select value into tk from public.app_config where key = 'discord_bot_token';
  select value into ch from public.app_config where key = 'discord_channel_id';
  select value into site from public.app_config where key = 'site_url';
  if tk is not null and ch is not null then
    perform net.http_post(
      url := 'https://discord.com/api/v10/channels/' || ch || '/messages',
      body := payload,
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bot ' || tk, 'User-Agent', 'DiscordBot (https://github.com/SubZax/ZCL, 1.0)'),
      timeout_milliseconds := 5000);
  elsif wh is not null then
    perform net.http_post(
      url := wh,
      body := jsonb_strip_nulls(payload || jsonb_build_object('username', 'ZambranoGD List', 'avatar_url', case when site is not null then site || 'img/favicon.png' end)),
      headers := jsonb_build_object('Content-Type', 'application/json', 'User-Agent', 'DiscordBot (https://github.com/SubZax/ZCL, 1.0)'),
      timeout_milliseconds := 5000);
  end if;
exception when others then
  null; -- un fallo de Discord nunca debe impedir crear un nivel
end $function$;

CREATE OR REPLACE FUNCTION public.announce_level(p_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  l record; n int; site text; vid text; fields jsonb; descr text;
  down_name text; out_name text; moons int; pts numeric;
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  select * into l from public.levels where id = p_id;
  if not found then return; end if;

  -- posición del nivel nuevo dentro de su lista
  select count(*) into n from public.levels x where x.plus = l.plus and (x.pos, x.id) <= (l.pos, l.id);
  -- el nivel que estaba en esa posición ahora está justo debajo
  select x.name into down_name from public.levels x
    where x.plus = l.plus and (x.pos, x.id) > (l.pos, l.id) order by x.pos, x.id limit 1;
  -- en la Lista, el nivel que queda en el puesto 151 sale del top y deja de dar puntos
  if not l.plus and n <= 150 then
    select x.name into out_name from public.levels x where not x.plus order by x.pos, x.id offset 150 limit 1;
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
  if l.plus then
    moons := case l.difficulty when 'Easy Demon' then 1 when 'Medium Demon' then 2 when 'Hard Demon' then 3 else 0 end;
    fields := fields || jsonb_build_array(
      jsonb_build_object('name', 'Dificultad', 'value', coalesce(l.difficulty, '—'), 'inline', true),
      jsonb_build_object('name', 'Lunas', 'value', '🌙 ' || moons, 'inline', true));
  elsif n <= 150 then
    pts := round((25 + 125 * power((150 - n) / 149.0, 1.5))::numeric, 2); -- misma fórmula que la web
    fields := fields || jsonb_build_array(jsonb_build_object('name', 'Puntos', 'value', pts::text, 'inline', true));
  end if;

  perform public._discord_send(jsonb_build_object('embeds', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'title', case when l.plus then '🌙 Nuevo nivel en la Lista +' else '🏆 Nuevo nivel en la Lista' end,
    'description', descr,
    'color', case when l.plus then 10181046 else 16761390 end,
    'url', case when site is not null then site || '#/level/' || l.id end,
    'image', case when vid is not null then jsonb_build_object('url', 'https://img.youtube.com/vi/' || vid || '/mqdefault.jpg') end,
    'fields', fields)))));
end $function$;

CREATE OR REPLACE FUNCTION public.announce_move(p_id bigint, p_from integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  l record; n int; other_name text; cnt int; site text; vid text; descr text; fields jsonb;
  top_name text; pts_old numeric; pts_new numeric;
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  select * into l from public.levels where id = p_id;
  if not found then return; end if;
  -- puesto actual dentro de su lista (cada lista tiene su propia numeración)
  select count(*) into n from public.levels x where x.plus = l.plus and (x.pos, x.id) <= (l.pos, l.id);
  if p_from is null or n = p_from then return; end if;

  if n < p_from then
    -- subió: el nivel que estaba en ese puesto queda justo debajo
    select x.name into other_name from public.levels x
      where x.plus = l.plus and (x.pos, x.id) > (l.pos, l.id) order by x.pos, x.id limit 1;
    descr := '⬆️ **' || l.name || '** sube del **#' || p_from || '** al **#' || n || '**';
    if other_name is not null then descr := descr || E'\n⬇️ **' || other_name || '** baja al **#' || (n + 1) || '**'; end if;
    cnt := p_from - n - 1;
    if cnt > 0 then descr := descr || E'\n↕️ ' || cnt || case when cnt = 1 then ' nivel más baja' else ' niveles más bajan' end || ' un puesto'; end if;
  else
    -- bajó: el nivel que estaba en ese puesto queda justo encima
    select x.name into other_name from public.levels x
      where x.plus = l.plus and (x.pos, x.id) < (l.pos, l.id) order by x.pos desc, x.id desc limit 1;
    descr := '⬇️ **' || l.name || '** baja del **#' || p_from || '** al **#' || n || '**';
    if other_name is not null then descr := descr || E'\n⬆️ **' || other_name || '** sube al **#' || (n - 1) || '**'; end if;
    cnt := n - p_from - 1;
    if cnt > 0 then descr := descr || E'\n↕️ ' || cnt || case when cnt = 1 then ' nivel más sube' else ' niveles más suben' end || ' un puesto'; end if;
  end if;

  fields := jsonb_build_array(
    jsonb_build_object('name', 'Antes', 'value', '#' || p_from, 'inline', true),
    jsonb_build_object('name', 'Ahora', 'value', '#' || n, 'inline', true));

  if not l.plus then
    -- top 150: solo esos niveles dan puntos (misma fórmula que la web)
    pts_old := case when p_from <= 150 then round((25 + 125 * power((150 - p_from) / 149.0, 1.5))::numeric, 2) else 0 end;
    pts_new := case when n <= 150 then round((25 + 125 * power((150 - n) / 149.0, 1.5))::numeric, 2) else 0 end;
    fields := fields || jsonb_build_array(jsonb_build_object('name', 'Puntos', 'value', trim_scale(pts_old) || ' → ' || trim_scale(pts_new), 'inline', true));
    if p_from <= 150 and n > 150 then
      select x.name into top_name from public.levels x where not x.plus order by x.pos, x.id offset 149 limit 1;
      descr := descr || E'\n📉 **' || l.name || '** sale del top 150 y deja de dar puntos';
      if top_name is not null then descr := descr || E'\n📈 **' || top_name || '** entra al top 150'; end if;
    elsif p_from > 150 and n <= 150 then
      select x.name into top_name from public.levels x where not x.plus order by x.pos, x.id offset 150 limit 1;
      descr := descr || E'\n📈 **' || l.name || '** entra al top 150';
      if top_name is not null then descr := descr || E'\n📉 **' || top_name || '** sale del top 150 y deja de dar puntos'; end if;
    end if;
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
end $function$;
