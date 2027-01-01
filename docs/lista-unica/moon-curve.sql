-- Curva de lunas para Easy, Medium y Hard Demon (solo estos niveles).
-- Entre ellos se ordenan por su posición en la lista única: el primero (el más alto) vale 65 lunas y el último, 1.
-- Fórmula: round(1 + 64 * ((n - k) / (n - 1))^1.5), con k = puesto entre los niveles E/M/H (1 = el más alto) y n = cuántos hay.
-- Extreme e Insane Demon siguen sin lunas. Los puntos no cambian.

create or replace function public._level_moons(p_id bigint)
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

-- Sustituye la tabla fija (1, 2, 3) por la curva en las funciones que calculan lunas.
do $$
declare f record; d text; n int; total int := 0;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
           where ns.nspname = 'public' and p.proname in ('_player_standing', 'announce_completion', 'announce_level', 'announce_move') loop
    d := pg_get_functiondef(f.oid);
    d := regexp_replace(d, 'case ([a-z]+)\.difficulty when ''Easy Demon'' then 1 when ''Medium Demon'' then 2 when ''Hard Demon'' then 3 else 0 end',
                        'public._level_moons(\1.id)', 'g');
    select count(*) into n from regexp_matches(d, '_level_moons', 'g');
    total := total + n;
    execute d;
  end loop;
  if total = 0 then raise exception 'No se encontró la tabla de lunas a sustituir'; end if;
end $$;
