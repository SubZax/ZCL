begin;
-- FASE 2 — aplicación en base de datos (NO EJECUTADO EN PRODUCCIÓN).
-- Ejecutar como: begin; \i fase2-apply.sql  ... commit;   (en el SQL editor, una sola transacción)
-- Cambios:
--  a) respaldo exacto de announce_level / announce_move (tabla fase2_function_backup)
--  b) create_level_at y move_level_at (atómicas)
--  c) announce_level / announce_move pasan a numeración unificada (sustituciones verificadas por conteo)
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


-- c) numeración unificada en los avisos (sustituciones con conteo esperado; si no coincide, se detiene)
create or replace function public._fase2_unify(d text, ea int, eb int, ec int) returns text language plpgsql as $$
declare r text := d;
  a_old text := 'select count(*) into n from public.levels x where x.plus = l.plus and (x.pos, x.id) <= (l.pos, l.id);';
  a_new text := 'select count(*) into n from public.levels x where (x.pos, x.id) <= (l.pos, l.id);';
  b_old text := 'where x.plus = l.plus and (x.pos, x.id) > (l.pos, l.id) order by x.pos, x.id limit 1;';
  b_new text := 'where (x.pos, x.id) > (l.pos, l.id) order by x.pos, x.id limit 1;';
  c_old text := 'where x.plus = l.plus and (x.pos, x.id) < (l.pos, l.id) order by x.pos desc, x.id desc limit 1;';
  c_new text := 'where (x.pos, x.id) < (l.pos, l.id) order by x.pos desc, x.id desc limit 1;';
begin
  if (length(r) - length(replace(r, a_old, ''))) / length(a_old) <> ea then raise exception 'FASE 2 DETENIDA: patrón A'; end if;
  if (length(r) - length(replace(r, b_old, ''))) / length(b_old) <> eb then raise exception 'FASE 2 DETENIDA: patrón B'; end if;
  if (length(r) - length(replace(r, c_old, ''))) / length(c_old) <> ec then raise exception 'FASE 2 DETENIDA: patrón C'; end if;
  r := replace(r, a_old, a_new); r := replace(r, b_old, b_new); r := replace(r, c_old, c_new);
  return r;
end $$;

do $$ declare d text; begin
  select def into d from public.fase2_function_backup where proname = 'announce_level' order by id desc limit 1;
  select public._fase2_unify(d, 1, 1, 0) into d;
  if (length(d) - length(replace(d, 'elsif n <= 150 then', ''))) / length('elsif n <= 150 then') <> 1 then raise exception 'FASE 2 DETENIDA: patrón D'; end if;
  d := replace(d, 'elsif n <= 150 then', 'elsif l.difficulty in (''Extreme Demon'', ''Insane Demon'') and n <= 150 then');
  execute d;
  select def into d from public.fase2_function_backup where proname = 'announce_move' order by id desc limit 1;
  select public._fase2_unify(d, 1, 1, 1) into d;
  if (length(d) - length(replace(d, 'if not l.plus then', ''))) / length('if not l.plus then') <> 1 then raise exception 'FASE 2 DETENIDA: patrón E'; end if;
  d := replace(d, 'if not l.plus then', 'if not l.plus and l.difficulty in (''Extreme Demon'', ''Insane Demon'') then');
  execute d;
end $$;
drop function public._fase2_unify(text, int, int, int);

-- verificación final
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in ('announce_level', 'announce_move') and pg_get_functiondef(p.oid) like '%x.plus = l.plus and (x.pos%') then
    raise exception 'FASE 2 DETENIDA: los avisos siguen usando numeración por lista';
  end if;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('create_level_at', 'move_level_at')) <> 2 then
    raise exception 'FASE 2 DETENIDA: funciones atómicas no creadas';
  end if;
end $$;

commit;
