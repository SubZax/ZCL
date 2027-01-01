-- ZCL: lista única (se elimina Lista +)
-- Cambios:
--  1) Los niveles de Lista + pasan a la lista única: plus = false. No cambian pos, score_pos, dificultad
--     ni lunas (las lunas dependen solo de la dificultad). No se borra ningún dato.
--  2) create_level_at: ya no admite niveles de Lista + (misma firma; ACL sin cambios).
--  3) guard_suggestion: ya no admite sugerencias para Lista +.
-- No modifica récords, envíos (submissions), sugerencias históricas ni perfiles.
-- Las columnas plus de submissions y to_plus de level_suggestions se conservan como historial.

-- 1) migración de datos (solo la marca)
update public.levels set plus = false where plus;

do $$ begin
  if exists (select 1 from public.levels where plus) then
    raise exception 'LISTA UNICA DETENIDA: quedan niveles marcados como Lista +';
  end if;
end $$;

-- 2) alta de niveles: solo lista única
create or replace function public.create_level_at(
  p_name text, p_creator text, p_gd_id text, p_video text, p_plus boolean,
  p_difficulty text, p_aredl_pos int, p_position int)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint; v_total int; v_idx int; v_ids bigint[];
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  if coalesce(p_plus, false) then raise exception 'La Lista + ya no existe: añade el nivel a la lista única.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'El nombre es obligatorio.'; end if;
  if p_difficulty is not null and p_difficulty not in ('Easy Demon', 'Medium Demon', 'Hard Demon', 'Insane Demon', 'Extreme Demon') then
    raise exception 'La dificultad debe estar entre Easy Demon y Extreme Demon.';
  end if;

  lock table public.levels in share row exclusive mode;

  select count(*) into v_total from public.levels;
  -- puesto vacío o 0 = al final; los demás se acotan al rango 1..N
  v_idx := case when coalesce(p_position, 0) = 0 then v_total
                else least(greatest(p_position - 1, 0), v_total) end;

  insert into public.levels (name, creator, gd_id, video, plus, difficulty, aredl_pos, pos)
  values (trim(p_name), coalesce(p_creator, ''), coalesce(p_gd_id, ''), coalesce(p_video, ''), false, p_difficulty,
          case when p_difficulty = 'Extreme Demon' then p_aredl_pos end,
          (select coalesce(max(pos), 0) + 1 from public.levels))
  returning id into v_id;

  select array(select l.id from public.levels l where l.id <> v_id order by l.pos, l.id) into v_ids;
  v_ids := v_ids[1:v_idx] || array[v_id] || v_ids[v_idx + 1:];
  perform public.set_level_order(v_ids);
  return v_id;
end $$;

-- 3) sugerencias: solo lista única
CREATE OR REPLACE FUNCTION public.guard_suggestion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b record; wait_s int;
begin
  if new.to_plus then
    raise exception 'La Lista + ya no existe. Sugiere el nivel para la lista.';
  end if;
  if new.to_main and exists (select 1 from public.levels l where l.gd_id = new.gd_id) then
    raise exception 'INLIST|Lista';
  end if;
  if exists (select 1 from public.level_suggestions s where s.user_id = new.user_id and s.gd_id = new.gd_id and s.status = 'pending') then
    raise exception 'DUPSUG';
  end if;
  if public.is_admin() then return new; end if;
  select reason, ends_at into b from public.bans
   where user_id = new.user_id and lifted_at is null and (ends_at is null or ends_at > now())
   order by created_at desc limit 1;
  if found then
    raise exception 'BANNED|%|%', coalesce(to_char(b.ends_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), ''), b.reason;
  end if;
  select ceil(extract(epoch from (max(created_at) + interval '30 minutes' - now())))::int into wait_s
    from public.level_suggestions where user_id = new.user_id and created_at > now() - interval '30 minutes';
  if wait_s is not null then raise exception 'SCOOLDOWN:%', wait_s; end if;
  return new;
end $function$;
