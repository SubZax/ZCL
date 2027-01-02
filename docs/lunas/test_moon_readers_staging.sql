-- Comprobación estática de lectores de lunas en staging. Solo lectura; termina en ROLLBACK.
-- Verifica que toda función que calcula lunas usa el valor fijo (moon_value) y que ninguna recalcula por posición
-- salvo la asignación, y que GDDL nunca escribe moon_value.
\set ON_ERROR_STOP 1
begin;
do $$
declare
  r record; n_fn int := 0; bad text := '';
begin
  -- 1. _level_moons debe leer moon_value
  if not exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                 where ns.nspname = 'public' and p.proname = '_level_moons' and p.prosrc like '%moon_value%') then
    raise exception 'T-R1 FALLA: _level_moons no lee moon_value';
  end if;
  raise notice 'T-R1 OK: _level_moons lee el valor fijo';

  -- 2. Ninguna función de lunas, salvo la curva de asignación, calcula el rango por posición
  for r in select p.proname, p.prosrc from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
           where ns.nspname = 'public' and p.prosrc ilike '%row_number()%over%order by pos%'
             and (p.prosrc ilike '%moon%' or p.prosrc like '%Easy Demon%') loop  -- los puntos (score_pos) ordenan por posición: es correcto
    n_fn := n_fn + 1;
    if r.proname <> '_level_moon_curve' then bad := bad || ' ' || r.proname; end if;
  end loop;
  if bad <> '' then raise exception 'T-R2 FALLA: calculan lunas por posición:%', bad; end if;
  raise notice 'T-R2 OK: solo _level_moon_curve calcula la curva por posición (%)', n_fn;

  -- 3. Las funciones de lunas de ZCL siguen llamando a _level_moons (no a la tabla fija 1/2/3)
  for r in select p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
           where ns.nspname = 'public' and p.proname in ('_player_standing', 'announce_level', 'announce_move')
             and p.prosrc like '%Easy Demon%then 1%' loop
    bad := bad || ' ' || r.proname;
  end loop;
  if bad <> '' then raise exception 'T-R3 FALLA: tabla fija de lunas aún presente en:%', bad; end if;
  raise notice 'T-R3 OK: ninguna función de lunas usa la tabla fija 1/2/3';

  -- 4. GDDL nunca escribe moon_value
  if exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
             where ns.nspname = 'public' and p.proname like 'gddl%' and p.prosrc ilike '%moon_value%') then
    raise exception 'T-R4 FALLA: una función GDDL referencia moon_value';
  end if;
  raise notice 'T-R4 OK: ninguna función GDDL referencia moon_value';

  -- 5. set_level_order y move_level_at no referencian moon_value
  if exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
             where ns.nspname = 'public' and p.proname in ('set_level_order', 'move_level_at') and p.prosrc ilike '%moon_value%') then
    raise exception 'T-R5 FALLA: reordenar toca moon_value';
  end if;
  raise notice 'T-R5 OK: reordenar y mover no tocan moon_value';
end $$;
rollback;
