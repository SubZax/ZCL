# Genera fase2-apply.sql y fase2-rollback.sql (sin BEGIN/COMMIT: se ejecutan dentro de una transacción).
# Los archivos SQL se leen tal cual (no se incrustan en literales Python) para no alterar \n ni comillas.
atomic = open('atomic-level-ops.sql', encoding='utf-8').read().split('\n', 1)[1]  # quita la línea de comentario
announce = open('announce-functions.sql', encoding='utf-8').read()

head = """-- FASE 2 — aplicación en base de datos (NO EJECUTADO EN PRODUCCIÓN)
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
"""

mid_c = """
-- c) avisos con numeración unificada y puntos del sistema real
"""

revoke_d = """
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
"""

apply_sql = head + atomic + mid_c + announce + revoke_d

rollback_sql = """-- FASE 2 — rollback (ejecutar dentro de una transacción). Restaura los avisos desde fase2_function_backup.
do $$ declare r record; begin
  for r in select def from public.fase2_function_backup order by id loop
    execute r.def;
  end loop;
end $$;
drop function if exists public.create_level_at(text, text, text, text, boolean, text, int, int);
drop function if exists public.move_level_at(bigint, int);
-- set_level_order vuelve a tener EXECUTE para PUBLIC y anon (estado original de producción)
grant execute on function public.set_level_order(bigint[]) to public, anon;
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
open('fase2-apply-prod.sql', 'w', encoding='utf-8').write('begin;\n' + apply_sql + '\ncommit;\n')
open('fase2-rollback-prod.sql', 'w', encoding='utf-8').write('begin;\n' + rollback_sql + '\ncommit;\n')
open('fase2-rollback.sql', 'w', encoding='utf-8').write(rollback_sql)
print('generados:', len(apply_sql), len(rollback_sql))
