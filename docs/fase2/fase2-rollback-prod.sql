begin;
-- FASE 2 — rollback (ejecutar dentro de una transacción). Restaura los avisos desde fase2_function_backup.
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

commit;
