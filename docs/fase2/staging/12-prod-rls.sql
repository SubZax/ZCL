-- RLS y políticas de PRODUCCIÓN para las tablas que existen en staging (copia de pg_policies, solo lectura).
-- Verificado por md5 de las políticas y del estado de RLS frente a producción (ver README, sección RLS).
-- NO replica las políticas de tablas que staging no tiene (messages, dms, reports, bans, notifications, …):
-- ver docs/fase2/RLS-audit.md.

-- Privilegios de tabla como en producción (solo lectura): anon solo SELECT en tablas públicas;
-- authenticated escribe en levels, records y submissions (la barrera real es RLS con is_admin()).
revoke all on all tables in schema public from anon, authenticated;
grant select on public.levels, public.records, public.profiles, public.admins to anon;
grant select on public.profiles, public.admins to authenticated;
grant select, insert, update, delete on public.levels, public.records, public.submissions to authenticated;

alter table public.levels enable row level security;
alter table public.records enable row level security;
alter table public.profiles enable row level security;
alter table public.admins enable row level security;
alter table public.app_config enable row level security;            -- sin políticas en producción
alter table public.levels_migration_backup enable row level security; -- sin políticas en producción

create policy "perfiles públicos" on public.profiles for select to public using (true);
create policy "editar mi perfil" on public.profiles for update to authenticated
  using ((id = auth.uid())) with check ((id = auth.uid()));
create policy "admins públicos" on public.admins for select to public using (true);
create policy "ver niveles" on public.levels for select to public using (true);
create policy "admin niveles" on public.levels for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "ver victors" on public.records for select to public using (true);
create policy "admin victors" on public.records for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
