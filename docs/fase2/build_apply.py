# Genera fase2-apply.sql y fase2-rollback.sql (sin BEGIN/COMMIT: se ejecutan dentro de una transacción).
atomic = open('atomic-level-ops.sql', encoding='utf-8').read()
atomic = atomic.split('\n', 1)[1]  # quita la primera línea de comentario
apply_sql = """-- FASE 2 — aplicación en base de datos (NO EJECUTADO EN PRODUCCIÓN).
-- Ejecutar como: begin; \\i fase2-apply.sql  ... commit;   (en el SQL editor, una sola transacción)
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
""" + atomic + """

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
"""
rollback_sql = """-- FASE 2 — rollback (ejecutar dentro de begin; ... commit;). Restaura los avisos desde fase2_function_backup.
do $$ declare r record; begin
  for r in select def from public.fase2_function_backup order by id loop
    execute r.def;
  end loop;
end $$;
drop function if exists public.create_level_at(text, text, text, text, boolean, text, int, int);
drop function if exists public.move_level_at(bigint, int);
do $$ begin
  if (select count(*) from public.fase2_function_backup) <> 2 then raise exception 'ROLLBACK DETENIDO: respaldo incompleto'; end if;
  if exists (select 1 from public.fase2_function_backup b join pg_proc p on p.proname = b.proname
             join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
             where pg_get_functiondef(p.oid) <> b.def) then
    raise exception 'ROLLBACK INCOMPLETO: definiciones distintas del respaldo';
  end if;
end $$;
-- La tabla fase2_function_backup se conserva como registro.
"""
open('fase2-apply.sql', 'w', encoding='utf-8').write(apply_sql)
# Versiones para ejecutar en producción: una sola transacción (si algo falla, no queda nada aplicado)
open('fase2-apply-prod.sql', 'w', encoding='utf-8').write('begin;\n' + apply_sql + '\ncommit;\n')
open('fase2-rollback-prod.sql', 'w', encoding='utf-8').write('begin;\n' + rollback_sql + '\ncommit;\n')
open('fase2-rollback.sql', 'w', encoding='utf-8').write(rollback_sql)
print('generados:', len(apply_sql), len(rollback_sql))
