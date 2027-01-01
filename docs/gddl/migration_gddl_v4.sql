-- GDDL v4 — MIGRACIÓN PREPARADA PARA STAGING. NO aplicar en producción sin autorización expresa de Subzax.
-- Idempotente en lo posible. Todo el bloque de la RPC es atómico (plpgsql): si algo falla, no queda nada a medias.
-- Supuestos verificados en staging (zcl_lu): levels(id bigint, gd_id text, pos int, difficulty text, aredl_pos int, score_pos int),
--   set_level_order(bigint[]) solo reasigna puestos existentes, is_admin() usa auth.uid().

begin;

-- 1. Columnas GDDL en levels. No tocan name, creator, video, difficulty, pos ni score_pos.
alter table public.levels
  add column if not exists gddl_status      text,
  add column if not exists gddl_rating      double precision,
  add column if not exists gddl_tier        integer,
  add column if not exists gddl_name        text,
  add column if not exists gddl_showcase    text,
  add column if not exists gddl_description text,
  add column if not exists gddl_synced_at   timestamptz;

do $$ begin
  alter table public.levels add constraint levels_gddl_status_chk check (gddl_status is null or gddl_status in ('ok','unrated'));
exception when duplicate_object then null; end $$;

-- 2. Catálogo de tags de GDDL (lectura pública; escritura solo por la RPC).
create table if not exists public.gddl_tags (
  id          integer primary key,
  name        text not null,
  description text,
  ordering    integer,
  updated_at  timestamptz not null default now()
);

-- 3. Tags de cada nivel: se guardan TODOS. rep_rank marca los dos representativos (1 y 2) o null.
create table if not exists public.level_gddl_tags (
  level_id    bigint not null references public.levels(id) on delete cascade,
  tag_id      integer not null references public.gddl_tags(id),
  react_count integer not null check (react_count >= 0),
  rep_rank    smallint check (rep_rank in (1,2)),
  primary key (level_id, tag_id)
);

-- 4. Vistas previas de sincronización. Solo service role y funciones SECURITY DEFINER (sin políticas para anon/authenticated).
create table if not exists public.gddl_sync_runs (
  id          bigserial primary key,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  status      text not null default 'previewed' check (status in ('previewed','applied','discarded')),
  payload     jsonb not null,
  summary     jsonb,
  applied_at  timestamptz
);

alter table public.gddl_tags        enable row level security;
alter table public.level_gddl_tags  enable row level security;
alter table public.gddl_sync_runs   enable row level security;

drop policy if exists "gddl_tags lectura" on public.gddl_tags;
create policy "gddl_tags lectura" on public.gddl_tags for select to anon, authenticated using (true);

drop policy if exists "level_gddl_tags lectura" on public.level_gddl_tags;
create policy "level_gddl_tags lectura" on public.level_gddl_tags for select to anon, authenticated using (true);

revoke all on public.gddl_sync_runs from anon, authenticated;
revoke all on public.gddl_tags from anon, authenticated;
revoke all on public.level_gddl_tags from anon, authenticated;
grant select on public.gddl_tags, public.level_gddl_tags to anon, authenticated;

-- 5. Aplicar una vista previa. Solo administradores. Atómica.
-- Payload (generado por la Edge Function gddl-sync):
--   { expected_pos: {levelId: pos}, order_ids: [levelId...] (ordenados por rating desc),
--     catalog: [{id,name,description,ordering}], updates: [{id, gddl_status, gddl_rating, gddl_tier, gddl_name,
--       gddl_showcase, gddl_description, tags: [{tag_id, react_count, rep_rank}]}] }
create or replace function public.gddl_apply_run(p_run bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r         public.gddl_sync_runs%rowtype;
  v_key     text;
  v_val     jsonb;
  v_cur     integer;
  v_ids     bigint[];
  v_u       jsonb;
  v_applied integer := 0;
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  -- Mismo bloqueo que move_level_at: serializa con movimientos manuales y con otras aplicaciones.
  lock table public.levels in share row exclusive mode;

  select * into r from public.gddl_sync_runs where id = p_run for update;
  if not found then raise exception 'Vista previa inexistente.'; end if;
  if r.status <> 'previewed' then raise exception 'Vista previa no aplicable (estado %).', r.status; end if;
  if r.created_at < now() - interval '30 minutes' then raise exception 'Vista previa caducada; genera una nueva.'; end if;

  -- Sin cambios desde la vista previa: ningún nivel ordenable debe haber cambiado de puesto.
  for v_key, v_val in select key, value from jsonb_each(coalesce(r.payload->'expected_pos', '{}'::jsonb)) loop
    select pos into v_cur from public.levels where id = v_key::bigint;
    if v_cur is null or v_cur <> (v_val #>> '{}')::integer then
      raise exception 'La lista cambió desde la vista previa (nivel %). Genera una nueva.', v_key;
    end if;
  end loop;

  -- Catálogo de tags
  insert into public.gddl_tags (id, name, description, ordering, updated_at)
  select (c->>'id')::integer, c->>'name', c->>'description', nullif(c->>'ordering','')::integer, now()
  from jsonb_array_elements(coalesce(r.payload->'catalog','[]'::jsonb)) c
  on conflict (id) do update set name = excluded.name, description = excluded.description,
                                 ordering = excluded.ordering, updated_at = now();

  -- Datos de cada nivel (difficulty, pos, score_pos y el resto de columnas no se tocan)
  for v_u in select * from jsonb_array_elements(coalesce(r.payload->'updates','[]'::jsonb)) loop
    update public.levels l set
      gddl_status      = v_u->>'gddl_status',
      gddl_rating      = nullif(v_u->>'gddl_rating','')::double precision,
      gddl_tier        = nullif(v_u->>'gddl_tier','')::integer,
      gddl_name        = v_u->>'gddl_name',
      gddl_showcase    = v_u->>'gddl_showcase',
      gddl_description = v_u->>'gddl_description',
      gddl_synced_at   = now()
    where l.id = (v_u->>'id')::bigint;
    if not found then raise exception 'Nivel inexistente en la vista previa (%).', v_u->>'id'; end if;

    delete from public.level_gddl_tags where level_id = (v_u->>'id')::bigint;
    insert into public.level_gddl_tags (level_id, tag_id, react_count, rep_rank)
    select (v_u->>'id')::bigint, (t->>'tag_id')::integer, (t->>'react_count')::integer, nullif(t->>'rep_rank','')::smallint
    from jsonb_array_elements(coalesce(v_u->'tags','[]'::jsonb)) t;

    v_applied := v_applied + 1;
  end loop;

  -- Reordenamiento por rating (solo pool ya filtrado por la Edge Function; usa la función existente)
  select coalesce(array_agg(x::bigint order by o), '{}') into v_ids
  from jsonb_array_elements_text(coalesce(r.payload->'order_ids','[]'::jsonb)) with ordinality as e(x, o);
  if array_length(v_ids, 1) is not null then
    perform public.set_level_order(v_ids);
  end if;

  update public.gddl_sync_runs set status = 'applied', applied_at = now() where id = p_run;
  return jsonb_build_object('applied_levels', v_applied, 'reordered', coalesce(array_length(v_ids,1),0));
end $$;

revoke all on function public.gddl_apply_run(bigint) from public, anon;
grant execute on function public.gddl_apply_run(bigint) to authenticated;

commit;
