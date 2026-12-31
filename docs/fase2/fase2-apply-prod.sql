begin;
-- FASE 2 — aplicación en base de datos (NO EJECUTADO EN PRODUCCIÓN)
-- Ejecutar dentro de una sola transacción. Cambios:
--  a) respaldo exacto de announce_level / announce_move (tabla fase2_function_backup)
--  b) create_level_at y move_level_at (atómicas, con validaciones de admin)
--  c) announce_level / announce_move: numeración unificada y puntos solo Extreme/Insane por score_pos
--  d) set_level_order: se revoca EXECUTE a PUBLIC y anon (sigue para authenticated; is_admin() sigue dentro)
-- No modifica datos de niveles, récords, perfiles ni envíos.

create table if not exists public.fase2_function_backup (
  id bigserial primary key,
  proname text not null,
  def text not null,
  created_at timestamptz not null default now()
);
alter table public.fase2_function_backup enable row level security;
revoke all on public.fase2_function_backup from public, anon, authenticated, service_role;

-- a) respaldo (solo si aún no existe)
do $$ begin
  if (select count(*) from public.fase2_function_backup) = 0 then
    insert into public.fase2_function_backup (proname, def)
      select p.proname, pg_get_functiondef(p.oid)
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('announce_level', 'announce_move');
  end if;
  if (select count(distinct proname) from public.fase2_function_backup) <> 2 then
    raise exception 'FASE 2 DETENIDA: respaldo de announce incompleto';
  end if;
end $$;

-- b) funciones atómicas
-- Cada función se ejecuta en una sola transacción: si cualquier paso falla, no queda nada a medias.
-- Requiere: public.is_admin(), public.set_level_order(bigint[]) y los triggers de score_pos ya existentes (Fase 1).

-- Alta de nivel en un puesto de la lista unificada.
-- p_position: puesto unificado (1..N); null o 0 = al final de su lista.
create or replace function public.create_level_at(
  p_name text, p_creator text, p_gd_id text, p_video text, p_plus boolean,
  p_difficulty text, p_aredl_pos int, p_position int)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint; v_main int; v_total int; v_lo int; v_end int; v_idx int; v_ids bigint[];
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'El nombre es obligatorio.'; end if;
  if p_plus is null then raise exception 'Indica si el nivel va en la Lista + o en la principal.'; end if;
  if p_plus and coalesce(p_difficulty, '') not in ('Easy Demon', 'Medium Demon', 'Hard Demon') then
    raise exception 'La Lista + solo admite niveles Easy Demon, Medium Demon o Hard Demon.';
  end if;
  if not p_plus and p_difficulty is not null and p_difficulty not in ('Easy Demon', 'Medium Demon', 'Hard Demon', 'Insane Demon', 'Extreme Demon') then
    raise exception 'La dificultad de la Lista debe estar entre Easy Demon y Extreme Demon.';
  end if;

  -- bloquea escrituras de cualquier cliente en la tabla hasta terminar (también frena INSERT/UPDATE/DELETE antiguos)
  lock table public.levels in share row exclusive mode;

  select count(*) into v_main from public.levels where not plus;
  select count(*) into v_total from public.levels;
  v_lo  := case when p_plus then v_main else 0 end;          -- primer índice (0-based) del grupo
  v_end := case when p_plus then v_total else v_main end;    -- índice posterior al último del grupo
  -- puesto vacío o 0 = al final de su lista; negativo = inicio de su lista (igual que el cliente anterior)
  v_idx := case when coalesce(p_position, 0) = 0 then v_end
                else least(greatest(p_position - 1, v_lo), v_end) end;

  insert into public.levels (name, creator, gd_id, video, plus, difficulty, aredl_pos, pos)
  values (trim(p_name), coalesce(p_creator, ''), coalesce(p_gd_id, ''), coalesce(p_video, ''), p_plus, p_difficulty,
          case when p_difficulty = 'Extreme Demon' then p_aredl_pos end,
          (select coalesce(max(pos), 0) + 1 from public.levels))
  returning id into v_id;

  select array(select l.id from public.levels l where l.id <> v_id order by l.plus, l.pos, l.id) into v_ids;
  v_ids := v_ids[1:v_idx] || array[v_id] || v_ids[v_idx + 1:];
  perform public.set_level_order(v_ids);                     -- mismo paso que antes, ahora dentro de la transacción
  return v_id;
end $$;

-- Movimiento atómico dentro de su lista (principal o Lista +).
-- Devuelve el puesto de origen y destino en la numeración unificada (la misma que muestra la web y usan los avisos).
create or replace function public.move_level_at(p_id bigint, p_position int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_plus boolean; v_main int; v_total int; v_lo int; v_end int; v_before bigint[]; v_i int; v_t int; v_ids bigint[];
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  lock table public.levels in share row exclusive mode;
  select plus into v_plus from public.levels where id = p_id;
  if not found then raise exception 'Nivel no encontrado.'; end if;

  select count(*) into v_main from public.levels where not plus;
  select count(*) into v_total from public.levels;
  v_lo  := case when v_plus then v_main else 0 end;
  v_end := case when v_plus then v_total else v_main end;

  select array(select l.id from public.levels l order by l.plus, l.pos, l.id) into v_before;
  v_i := array_position(v_before, p_id) - 1;                 -- 0-based
  v_t := least(greatest(coalesce(p_position, 1) - 1, v_lo), v_end - 1);  -- vacío = 1; negativo = inicio de su lista
  v_ids := array_remove(v_before, p_id);
  v_ids := v_ids[1:v_t] || array[p_id] || v_ids[v_t + 1:];
  if v_ids = v_before then
    return jsonb_build_object('from', v_i + 1, 'to', v_t + 1, 'changed', false);
  end if;
  perform public.set_level_order(v_ids);
  return jsonb_build_object('from', v_i + 1, 'to', v_t + 1, 'changed', true);
end $$;

revoke execute on function public.create_level_at(text, text, text, text, boolean, text, int, int) from public, anon;
revoke execute on function public.move_level_at(bigint, int) from public, anon;
grant execute on function public.create_level_at(text, text, text, text, boolean, text, int, int) to authenticated;
grant execute on function public.move_level_at(bigint, int) to authenticated;

-- c) avisos con numeración unificada y puntos del sistema real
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

-- d) set_level_order: sin EXECUTE para PUBLIC ni anon. Ninguna función vigente la llama desde el cliente;
--    create_level_at y move_level_at la usan desde dentro (SECURITY DEFINER, dueño postgres).
revoke execute on function public.set_level_order(bigint[]) from public, anon;

-- verificación final
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in ('announce_level', 'announce_move')
               and (pg_get_functiondef(p.oid) like '%x.plus = l.plus and (x.pos%' or pg_get_functiondef(p.oid) like '%elsif n <= 150%')) then
    raise exception 'FASE 2 DETENIDA: los avisos conservan la lógica anterior';
  end if;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('create_level_at', 'move_level_at')) <> 2 then
    raise exception 'FASE 2 DETENIDA: funciones atómicas no creadas';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace, lateral aclexplode(p.proacl) a
             where n.nspname = 'public' and p.proname = 'set_level_order' and (a.grantee = 0 or a.grantee = 'anon'::regrole)) then
    raise exception 'FASE 2 DETENIDA: set_level_order sigue accesible para PUBLIC o anon';
  end if;
end $$;

commit;
