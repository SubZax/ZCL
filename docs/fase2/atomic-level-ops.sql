-- Fase 2: altas y movimientos atómicos. NO aplicado a producción; lo aplica fase2-apply.sql.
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
