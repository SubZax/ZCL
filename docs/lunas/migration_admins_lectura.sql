-- Lectura de admins solo para usuarios autenticados.
-- Sustituye la política pública "admins públicos" (SELECT true). Mantiene el privilegio de tabla para anon:
-- con RLS, anon recibe cero filas en vez de un error, así que la carga pública de la web no se rompe.
-- Dependencias comprobadas en app.js: loadDB usa admins para las insignias de administrador (anónimos verán
-- cero insignias); la comprobación de propietario (línea 125) ya va autenticada; set_admin y is_admin() no se ven afectados.
-- Orden: después de migration_security_hardening.sql. SOLO STAGING hasta autorización expresa para producción.
alter table public.admins enable row level security;
drop policy if exists "admins públicos" on public.admins;
drop policy if exists "admins lectura autenticados" on public.admins;
create policy "admins lectura autenticados" on public.admins for select to authenticated using (true);
