-- SUSTITUTO DE SUPABASE VAULT PARA STAGING LOCAL. Solo imita la forma de la API (tabla, vista, funciones).
-- NO cifra nada ni es Vault real: los valores se guardan en claro. Usar solo con valores falsos.

create schema if not exists vault;
create table if not exists vault.secrets (
  id uuid primary key default gen_random_uuid(),
  name text unique,
  description text not null default '',
  secret text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create or replace view vault.decrypted_secrets as
  select id, name, description, secret as decrypted_secret, created_at, updated_at from vault.secrets;

create or replace function vault.create_secret(new_secret text, new_name text default null, new_description text default '')
returns uuid language sql as $$
  insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id
$$;

create or replace function vault.update_secret(secret_id uuid, new_secret text, new_name text default null, new_description text default null)
returns void language sql as $$
  update vault.secrets set secret = new_secret, name = coalesce(new_name, name),
    description = coalesce(new_description, description), updated_at = now() where id = secret_id
$$;

-- Vault de Supabase: solo el propietario (postgres) lee la vista; los roles de API no tienen acceso.
revoke all on schema vault from public, anon, authenticated, service_role;
revoke all on vault.secrets from public, anon, authenticated, service_role;
revoke all on vault.decrypted_secrets from public, anon, authenticated, service_role;

-- Solo para pruebas: los tests de avisos (rol authenticated) leen los mensajes capturados.
grant select on public.test_sent to authenticated;
