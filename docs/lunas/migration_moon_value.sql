-- Lunas congeladas: levels.moon_value (solo Easy, Medium y Hard Demon).
-- Orden de migraciones: 1) moon-curve.sql  2) unify-single-list.sql (ya aplicada en producción)
--                       3) migration_gddl_v4.sql  4) migration_moon_value.sql  5) migration_moon_corrections.sql
-- Requisito: moon-curve.sql aplicado (define la curva original en _level_moons).
-- Aplicar solo en staging (zcl_lu), en una transacción: psql -1 -v ON_ERROR_STOP=1.
--
-- Reglas:
--  * Al ingresar a Easy/Medium/Hard se asigna el valor de la curva vigente, y queda fijo.
--  * Mover niveles (move_level_at, set_level_order, GDDL) NO cambia moon_value.
--  * Insertar un nivel no cambia el valor de ningún otro nivel.
--  * Salir de E/M/H conserva el valor; volver a entrar no lo recalcula.
--  * moon_value solo puede cambiar por asignación (este archivo) o por una corrección aprobada
--    (migration_moon_corrections.sql). La guardia de escritura lo impone en la base de datos.

lock table public.levels in share row exclusive mode;

do $$
begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public' and p.proname = '_level_moons') then
    raise exception 'Falta _level_moons: aplicar moon-curve.sql antes de esta migración.';
  end if;
end $$;

-- 1. Curva original, renombrada. Solo sirve para calcular el valor al ingresar.
create or replace function public._level_moon_curve(p_id bigint)
returns integer language sql stable set search_path = '' as $$
  select coalesce((
    select case when e.n <= 1 then 65
                else round(1 + 64 * power((e.n - e.k)::numeric / (e.n - 1), 1.5))::int end
    from (select id,
                 row_number() over (order by pos, id) as k,
                 count(*) over () as n
          from public.levels
          where difficulty in ('Easy Demon', 'Medium Demon', 'Hard Demon')) e
    where e.id = p_id), 0);
$$;

-- 2. Columna y copia inicial de los valores actuales (misma curva, mismas posiciones).
alter table public.levels add column if not exists moon_value integer;

update public.levels
   set moon_value = public._level_moon_curve(id)
 where difficulty in ('Easy Demon', 'Medium Demon', 'Hard Demon');

alter table public.levels drop constraint if exists levels_moon_value_chk;
alter table public.levels add constraint levels_moon_value_chk
  check (moon_value is null or moon_value between 1 and 65);

-- 3. Guardia de escritura: moon_value solo cambia con la marca de la sesión (local a la transacción).
create or replace function public._moon_write_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('zcl.moon_write', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' and new.moon_value is not null then
    raise exception 'moon_value no puede fijarse al crear un nivel';
  end if;
  if tg_op = 'UPDATE' and new.moon_value is distinct from old.moon_value then
    raise exception 'moon_value solo cambia por asignación o por una corrección aprobada';
  end if;
  return new;
end $$;

drop trigger if exists levels_moon_write_guard on public.levels;
create trigger levels_moon_write_guard
  before insert or update of moon_value on public.levels
  for each row execute function public._moon_write_guard();

-- 4. Auditoría de todo cambio de moon_value (la tabla y sus permisos están en migration_moon_corrections.sql).
create table if not exists public.moon_value_audit (
  id bigserial primary key,
  level_id bigint not null,          -- sin FK: la auditoría sobrevive al borrado del nivel
  old_value integer,
  new_value integer,
  reason text not null,
  actor uuid,
  created_at timestamptz not null default now()
);
alter table public.moon_value_audit enable row level security;
revoke all on public.moon_value_audit from public, anon, authenticated;
grant select on public.moon_value_audit to authenticated;
drop policy if exists moon_audit_admin_read on public.moon_value_audit;
create policy moon_audit_admin_read on public.moon_value_audit
  for select to authenticated using (public.is_admin());

create or replace function public._moon_value_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.moon_value is distinct from old.moon_value then
    insert into public.moon_value_audit (level_id, old_value, new_value, reason, actor)
    values (new.id, old.moon_value, new.moon_value,
            coalesce(nullif(current_setting('zcl.moon_reason', true), ''), 'asignación al ingresar a la lista'),
            auth.uid());
  end if;
  return new;
end $$;

drop trigger if exists levels_moon_value_audit on public.levels;
create trigger levels_moon_value_audit
  after update of moon_value on public.levels
  for each row execute function public._moon_value_audit();

-- 5. Asignación: solo si el nivel está en E/M/H y aún no tiene valor. Nunca toca otros niveles.
create or replace function public._assign_moon_value(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('zcl.moon_write', 'on', true);
  update public.levels l
     set moon_value = public._level_moon_curve(l.id)
   where l.id = p_id
     and l.moon_value is null
     and l.difficulty in ('Easy Demon', 'Medium Demon', 'Hard Demon');
  perform set_config('zcl.moon_write', 'off', true);
end $$;

create or replace function public._levels_moon_assign_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- create_level_at inserta con el puesto aún provisional y asigna después, con el puesto definitivo
  if tg_op = 'INSERT' and coalesce(current_setting('zcl.moon_defer', true), '') = 'on' then
    return null;
  end if;
  if tg_op = 'INSERT' or new.difficulty is distinct from old.difficulty then
    perform public._assign_moon_value(new.id);
  end if;
  return null;
end $$;

drop trigger if exists levels_moon_assign on public.levels;
create trigger levels_moon_assign
  after insert or update of difficulty on public.levels
  for each row execute function public._levels_moon_assign_trg();

-- 6. Lector: _level_moons lee el valor fijo. Las funciones que ya lo usan (_player_standing, announce_*)
--    no cambian.
create or replace function public._level_moons(p_id bigint)
returns integer language sql stable set search_path = '' as $$
  select coalesce((select l.moon_value
                   from public.levels l
                   where l.id = p_id
                     and l.difficulty in ('Easy Demon', 'Medium Demon', 'Hard Demon')), 0);
$$;

-- 7. Alta de niveles: el valor se asigna con el puesto definitivo.
create or replace function public.create_level_at(p_name text, p_creator text, p_gd_id text, p_video text,
                                                   p_plus boolean, p_difficulty text, p_aredl_pos integer, p_position integer)
returns bigint
language plpgsql security definer set search_path = ''
as $function$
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
  v_idx := case when coalesce(p_position, 0) = 0 then v_total
                else least(greatest(p_position - 1, 0), v_total) end;

  perform set_config('zcl.moon_defer', 'on', true);
  insert into public.levels (name, creator, gd_id, video, plus, difficulty, aredl_pos, pos)
  values (trim(p_name), coalesce(p_creator, ''), coalesce(p_gd_id, ''), coalesce(p_video, ''), false, p_difficulty,
          case when p_difficulty = 'Extreme Demon' then p_aredl_pos end,
          (select coalesce(max(pos), 0) + 1 from public.levels))
  returning id into v_id;
  perform set_config('zcl.moon_defer', 'off', true);

  select array(select l.id from public.levels l where l.id <> v_id order by l.pos, l.id) into v_ids;
  v_ids := v_ids[1:v_idx] || array[v_id] || v_ids[v_idx + 1:];
  perform public.set_level_order(v_ids);

  perform public._assign_moon_value(v_id);
  return v_id;
end $function$;

-- 8. Nadie escribe moon_value directamente desde la API.
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ') into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'levels' and column_name <> 'moon_value';
  revoke update on public.levels from authenticated;
  execute format('grant update (%s) on public.levels to authenticated', cols);
end $$;

-- 9. La corrección administrativa libre (admin_set_moon_value) no existe: se sustituye por
--    migration_moon_corrections.sql, con aprobación de un segundo administrador.
drop function if exists public.admin_set_moon_value(bigint, integer, text);
