-- Correcciones individuales de lunas: permisos por capacidad, solicitud, aprobación y auditoría consultable.
-- Orden: después de migration_moon_value.sql. Aplicar solo en staging: psql -1 -v ON_ERROR_STOP=1.
--
-- Modelo:
--  * Capacidades explícitas por administrador (admin_capabilities): 'moon_request' y 'moon_approve'.
--    No se conceden por API: se insertan con SQL por el propietario de la base de datos.
--  * Una corrección la solicita quien tiene 'moon_request' (motivo obligatorio) y la aprueba o rechaza
--    OTRO administrador con 'moon_approve'. La aprobación aplica el cambio en la misma transacción.
--  * Solo una corrección pendiente por nivel (índice único parcial).
--  * Si el valor cambió desde la solicitud, la aprobación falla: no se aplica nada.
--  * Nada de recálculos globales: cada corrección toca un único nivel.

-- 1. Capacidades por administrador
create table if not exists public.admin_capabilities (
  user_id uuid not null,
  capability text not null check (capability in ('moon_request', 'moon_approve')),
  granted_at timestamptz not null default now(),
  primary key (user_id, capability)
);
alter table public.admin_capabilities enable row level security;
revoke all on public.admin_capabilities from public, anon, authenticated;
grant select on public.admin_capabilities to authenticated;
drop policy if exists admin_capabilities_admin_read on public.admin_capabilities;
create policy admin_capabilities_admin_read on public.admin_capabilities
  for select to authenticated using (public.is_admin());

create or replace function public.has_capability(p_cap text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admin_capabilities c
                 where c.user_id = auth.uid() and c.capability = p_cap);
$$;

-- 2. Correcciones: solicitud, decisión y cancelación
create table if not exists public.moon_corrections (
  id bigserial primary key,
  level_id bigint not null,
  old_value integer not null,
  new_value integer not null check (new_value between 1 and 65),
  reason text not null check (length(btrim(reason)) >= 10),
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  check (old_value <> new_value),
  check (decided_by is null or decided_by <> requested_by),
  check ((status = 'pending') = (decided_at is null))
);
create unique index if not exists moon_corrections_one_pending
  on public.moon_corrections (level_id) where status = 'pending';

alter table public.moon_corrections enable row level security;
revoke all on public.moon_corrections from public, anon, authenticated;
grant select on public.moon_corrections to authenticated;
drop policy if exists moon_corrections_admin_read on public.moon_corrections;
create policy moon_corrections_admin_read on public.moon_corrections
  for select to authenticated using (public.is_admin());

-- 3. Auditoría: registra la corrección y quién la solicitó (el actor es quien aprobó)
alter table public.moon_value_audit add column if not exists correction_id bigint;
alter table public.moon_value_audit add column if not exists requested_by uuid;

create or replace function public._moon_value_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_corr_id bigint := nullif(current_setting('zcl.moon_correction', true), '')::bigint;
  v_requested uuid;
begin
  if new.moon_value is distinct from old.moon_value then
    if v_corr_id is not null then
      select c.requested_by into v_requested from public.moon_corrections c where c.id = v_corr_id;
    end if;
    insert into public.moon_value_audit (level_id, old_value, new_value, reason, actor, correction_id, requested_by)
    values (new.id, old.moon_value, new.moon_value,
            coalesce(nullif(current_setting('zcl.moon_reason', true), ''), 'asignación al ingresar a la lista'),
            auth.uid(), v_corr_id, v_requested);
  end if;
  return new;
end $$;

-- 4. Funciones públicas (todas comprueban is_admin y la capacidad)
create or replace function public.admin_request_moon_correction(p_level bigint, p_value integer, p_reason text)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_old integer; v_diff text; v_id bigint; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  if not public.has_capability('moon_request') then
    raise exception 'No tienes permiso para solicitar correcciones de lunas.';
  end if;
  if p_value is null or p_value < 1 or p_value > 65 then
    raise exception 'El valor de lunas debe estar entre 1 y 65.';
  end if;
  if length(v_reason) < 10 then
    raise exception 'Indica un motivo de al menos 10 caracteres.';
  end if;
  select l.moon_value, l.difficulty into v_old, v_diff from public.levels l where l.id = p_level for update;
  if not found then raise exception 'Nivel no encontrado.'; end if;
  if v_diff not in ('Easy Demon', 'Medium Demon', 'Hard Demon') then
    raise exception 'Solo los niveles Easy, Medium y Hard Demon tienen lunas.';
  end if;
  if v_old is null then raise exception 'El nivel no tiene valor de lunas asignado.'; end if;
  if v_old = p_value then raise exception 'El valor nuevo es igual al actual.'; end if;

  insert into public.moon_corrections (level_id, old_value, new_value, reason, requested_by)
  values (p_level, v_old, p_value, v_reason, auth.uid())
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'Ya hay una corrección pendiente para este nivel.';
end $$;

create or replace function public.admin_decide_moon_correction(p_id bigint, p_approve boolean, p_note text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  c record; v_cur integer; v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  if not public.has_capability('moon_approve') then
    raise exception 'No tienes permiso para aprobar correcciones de lunas.';
  end if;

  select * into c from public.moon_corrections where id = p_id for update;
  if not found then raise exception 'Corrección no encontrada.'; end if;
  if c.status <> 'pending' then raise exception 'La corrección ya no está pendiente.'; end if;
  if c.requested_by = auth.uid() then
    raise exception 'Otro administrador debe aprobar o rechazar la corrección.';
  end if;

  if not p_approve then
    update public.moon_corrections
       set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = v_note
     where id = c.id;
    return;
  end if;

  select l.moon_value into v_cur from public.levels l where l.id = c.level_id for update;
  if v_cur is distinct from c.old_value then
    raise exception 'El valor cambió desde la solicitud (actual %, solicitado desde %). Rechaza la corrección y vuelve a solicitarla.',
      v_cur, c.old_value;
  end if;

  perform set_config('zcl.moon_write', 'on', true);
  perform set_config('zcl.moon_reason', c.reason, true);
  perform set_config('zcl.moon_correction', c.id::text, true);
  update public.levels set moon_value = c.new_value where id = c.level_id;
  -- set_config(..., true) dura hasta el final de la transacción: limpiar para que no se atribuya a otros cambios
  perform set_config('zcl.moon_write', 'off', true);
  perform set_config('zcl.moon_reason', '', true);
  perform set_config('zcl.moon_correction', '', true);

  update public.moon_corrections
     set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = v_note
   where id = c.id;
end $$;

create or replace function public.admin_cancel_moon_correction(p_id bigint)
returns void
language plpgsql security definer set search_path = '' as $$
declare c record;
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  select * into c from public.moon_corrections where id = p_id for update;
  if not found then raise exception 'Corrección no encontrada.'; end if;
  if c.requested_by <> auth.uid() then raise exception 'Solo quien la solicitó puede cancelarla.'; end if;
  if c.status <> 'pending' then raise exception 'La corrección ya no está pendiente.'; end if;
  update public.moon_corrections set status = 'cancelled', decided_at = now() where id = c.id;
end $$;

-- 5. Privilegios: ejecución solo para usuarios autenticados; las comprobaciones están dentro de cada función
revoke all on function public.has_capability(text) from public, anon;
revoke all on function public.admin_request_moon_correction(bigint, integer, text) from public, anon;
revoke all on function public.admin_decide_moon_correction(bigint, boolean, text) from public, anon;
revoke all on function public.admin_cancel_moon_correction(bigint) from public, anon;
grant execute on function public.has_capability(text) to authenticated;
grant execute on function public.admin_request_moon_correction(bigint, integer, text) to authenticated;
grant execute on function public.admin_decide_moon_correction(bigint, boolean, text) to authenticated;
grant execute on function public.admin_cancel_moon_correction(bigint) to authenticated;
