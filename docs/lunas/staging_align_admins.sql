-- SOLO STAGING. Reproduce la columna real de producción admins.is_owner (ya existe en producción; no es una migración de producción).
-- Se ejecuta en run-moon-value.sh antes de cargar el snapshot.
alter table public.admins add column if not exists is_owner boolean not null default false;
