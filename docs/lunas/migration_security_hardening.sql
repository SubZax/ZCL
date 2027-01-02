-- Endurecimiento de privilegios de funciones de trigger y de uso interno.
-- Orden: después de migration_moon_corrections.sql. Aplicar solo en staging: psql -1 -v ON_ERROR_STOP=1.
-- Un trigger se dispara sin que quien escribe la fila tenga EXECUTE sobre la función, así que quitar EXECUTE
-- a PUBLIC/anon/authenticated no desactiva ningún trigger. Las funciones de administración no se tocan aquí.
-- Si una función de esta lista la llamara la aplicación por RPC, el cambio lo rompería: la lista se ha
-- comprobado contra app.js (rpc/*): ninguna de estas funciones aparece.

do $$
declare f text;
begin
  foreach f in array array[
    -- nuevas de lunas (uso interno y triggers)
    'public._assign_moon_value(bigint)',
    'public._levels_moon_assign_trg()',
    'public._moon_write_guard()',
    'public._moon_value_audit()',
    'public._level_moon_curve(bigint)',
    -- existentes de triggers (no son RPC de la aplicación)
    'public._levels_score_recalc()',
    'public.link_record_user()',
    'public.guard_setup()',
    'public.guard_submission()',
    'public.guard_suggestion()',
    'public.notify_revert()',
    'public.notify_submission()',
    'public.notify_suggestion()'
  ] loop
    if to_regprocedure(f) is not null then
      execute format('revoke all on function %s from public, anon, authenticated', f);
    end if;
  end loop;
end $$;
