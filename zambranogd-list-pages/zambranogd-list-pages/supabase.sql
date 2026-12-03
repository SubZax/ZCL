-- =====================================================================
-- ZambranoGD's Community List · esquema de Supabase
-- Pégalo COMPLETO en Supabase > SQL Editor > New query > Run
-- =====================================================================

-- 1. TABLAS -----------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (char_length(username) between 3 and 20),
  username_lc text generated always as (lower(username)) stored unique,
  discord_id text,
  avatar_url text,
  bio text check (bio is null or char_length(bio) <= 300),
  links jsonb not null default '{}'::jsonb check (jsonb_typeof(links) = 'object' and char_length(links::text) < 1200),
  created_at timestamptz not null default now(),
  constraint avatar_ok check (avatar_url is null or (char_length(avatar_url) < 24000
    and (avatar_url ~ '^https://cdn\.discordapp\.com/' or avatar_url ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$')))
);
create table public.admins (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  is_owner boolean not null default false
);
create table public.levels (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 1 and 60),
  creator text not null default '' check (char_length(creator) <= 60),
  gd_id text not null default '' check (gd_id ~ '^[0-9]{0,12}$'),
  video text not null default '' check (video = '' or video ~ '^https?://'),
  pos int not null default 0
);
create table public.records (
  id bigint generated always as identity primary key,
  level_id bigint not null references public.levels(id) on delete cascade,
  player text not null check (char_length(player) between 1 and 30),
  player_lc text generated always as (lower(player)) stored,
  user_id uuid references public.profiles(id) on delete set null,
  percent int not null default 100 check (percent between 1 and 100),
  video text not null default '' check (video = '' or video ~ '^https?://'),
  created_at timestamptz not null default now(),
  unique (level_id, player_lc)
);
create table public.player_meta (
  key text primary key,
  name text not null,
  bonus numeric not null default 0 check (abs(bonus) <= 100000),
  title text not null default '' check (char_length(title) <= 30)
);
create table public.submissions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  level_name text not null check (char_length(level_name) between 1 and 60),
  video text not null check (video ~ '^https?://' and char_length(video) <= 300),
  notes text not null default '' check (char_length(notes) <= 300),
  status text not null default 'pending' check (status in ('pending','accepted','rejected')),
  mod_note text check (mod_note is null or char_length(mod_note) <= 300),
  reviewed_by uuid,
  created_at timestamptz not null default now()
);
create table public.level_submissions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  creator text not null check (char_length(creator) between 1 and 60),
  gd_id text not null check (gd_id ~ '^[0-9]{1,12}$'),
  video text not null default '' check (video = '' or video ~ '^https://(www\.|m\.)?(youtube\.com|youtu\.be)/'),
  difficulty text not null check (difficulty in ('Auto','Easy','Normal','Hard','Harder','Insane','Easy Demon','Medium Demon','Hard Demon','Insane Demon','Extreme Demon')),
  status text not null default 'pending' check (status in ('pending','accepted','rejected')),
  mod_note text check (mod_note is null or char_length(mod_note) <= 300),
  reviewed_by uuid,
  created_at timestamptz not null default now(),
  approved_at timestamptz
);
create table public.bans (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(reason) between 1 and 300),
  ends_at timestamptz,            -- null = permanente
  banned_by uuid,
  created_at timestamptz not null default now(),
  lifted_at timestamptz
);
create table public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null default '',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.notifications (user_id, created_at desc);
create view public.records_pub with (security_invoker = true) as
  select r.id, r.level_id, r.player, r.percent, r.video, r.user_id, p.avatar_url
  from public.records r left join public.profiles p on p.id = r.user_id;

-- 2. FUNCIONES --------------------------------------------------------
create function public.is_admin() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;
create function public.is_owner() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.admins where user_id = auth.uid() and is_owner) $$;

create function public.set_admin(p_username text, p_make boolean) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not public.is_owner() then raise exception 'Solo el propietario puede cambiar admins.'; end if;
  select id into uid from public.profiles where username_lc = lower(btrim(p_username));
  if uid is null then raise exception 'No existe ningún usuario con ese nombre.'; end if;
  if p_make then insert into public.admins (user_id) values (uid) on conflict do nothing;
  else delete from public.admins where user_id = uid and is_owner = false; end if;
end $$;

create function public.set_level_order(ids bigint[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Solo administradores.'; end if;
  update public.levels l set pos = o.ord from unnest(ids) with ordinality as o(id, ord) where l.id = o.id;
end $$;

-- Crea el perfil al registrarse con Discord
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb); base text; nm text; n int := 1; av text;
begin
  base := coalesce(meta->'custom_claims'->>'global_name', meta->>'full_name', meta->>'name', 'jugador');
  base := left(btrim(regexp_replace(base, '[^[:alnum:]_ .-]', '', 'g')), 20);
  if char_length(base) < 3 then base := 'jugador'; end if;
  nm := base;
  while exists (select 1 from public.profiles where username_lc = lower(nm)) loop
    n := n + 1; nm := left(base, 17) || n::text;
  end loop;
  av := coalesce(meta->>'avatar_url', meta->>'picture');
  insert into public.profiles (id, username, discord_id, avatar_url)
  values (new.id, nm, meta->>'provider_id', case when av ~ '^https://cdn\.discordapp\.com/' then av end);
  update public.records set user_id = new.id where player_lc = lower(nm) and user_id is null;
  return new;
end $$;

create function public.link_record_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.user_id := (select id from public.profiles where username_lc = lower(new.player));
  return new;
end $$;

-- Bloquea envíos de baneados y aplica el cooldown de 2 horas para niveles
create function public.guard_submission() returns trigger language plpgsql security definer set search_path = public as $$
declare b record; wait_s int;
begin
  select reason, ends_at into b from public.bans
   where user_id = new.user_id and lifted_at is null and (ends_at is null or ends_at > now())
   order by created_at desc limit 1;
  if found then
    raise exception 'BANNED|%|%', coalesce(to_char(b.ends_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), ''), b.reason;
  end if;
  if tg_table_name = 'level_submissions' then
    select ceil(extract(epoch from (max(created_at) + interval '2 hours' - now())))::int into wait_s
      from public.level_submissions where user_id = new.user_id and created_at > now() - interval '2 hours';
    if wait_s is not null then raise exception 'COOLDOWN:%', wait_s; end if;
  end if;
  return new;
end $$;

create function public.approve_stamp() returns trigger language plpgsql as $$
begin
  if new.status = 'accepted' and old.status <> 'accepted' then new.approved_at := now(); end if;
  return new;
end $$;

-- Notificaciones automáticas
create function public.notify_submission() returns trigger language plpgsql security definer set search_path = public as $$
declare what text := case when tg_table_name = 'submissions' then 'récord' else 'nivel' end;
        nm text := coalesce(to_jsonb(new)->>'level_name', to_jsonb(new)->>'name');
        n text := coalesce(new.mod_note, '');
begin
  if new.status is distinct from old.status and new.status in ('accepted','rejected') then
    insert into public.notifications (user_id, type, title, body) values (new.user_id, new.status,
      'Tu ' || what || case when new.status = 'accepted' then ' fue aceptado' else ' fue rechazado' end,
      '"' || nm || '"' || case when n <> '' then ' — Nota del moderador: ' || n else '' end);
  elsif new.mod_note is distinct from old.mod_note and n <> '' then
    insert into public.notifications (user_id, type, title, body)
    values (new.user_id, 'note', 'Nota sobre tu ' || what, '"' || nm || '" — ' || n);
  end if;
  return new;
end $$;

create function public.notify_ban() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.notifications (user_id, type, title, body) values (new.user_id, 'ban', 'Has sido baneado',
      'Razón: ' || new.reason || '. Duración: ' || case when new.ends_at is null then 'permanente'
        else 'hasta ' || to_char(new.ends_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' end);
  elsif new.lifted_at is not null and old.lifted_at is null then
    insert into public.notifications (user_id, type, title, body)
    values (new.user_id, 'unban', 'Tu baneo fue levantado', 'Ya puedes volver a enviar récords y niveles.');
  end if;
  return new;
end $$;

-- 3. TRIGGERS ---------------------------------------------------------
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
create trigger records_link before insert or update of player on public.records for each row execute function public.link_record_user();
create trigger submissions_guard before insert on public.submissions for each row execute function public.guard_submission();
create trigger level_submissions_guard before insert on public.level_submissions for each row execute function public.guard_submission();
create trigger level_submissions_stamp before update on public.level_submissions for each row execute function public.approve_stamp();
create trigger submissions_notify after update on public.submissions for each row execute function public.notify_submission();
create trigger level_submissions_notify after update on public.level_submissions for each row execute function public.notify_submission();
create trigger bans_notify after insert or update on public.bans for each row execute function public.notify_ban();

-- 4. SEGURIDAD (RLS) --------------------------------------------------
alter table public.profiles enable row level security;
alter table public.admins enable row level security;
alter table public.levels enable row level security;
alter table public.records enable row level security;
alter table public.player_meta enable row level security;
alter table public.submissions enable row level security;
alter table public.level_submissions enable row level security;
alter table public.bans enable row level security;
alter table public.notifications enable row level security;

create policy "perfiles públicos" on public.profiles for select using (true);
create policy "editar mi perfil" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy "admins públicos" on public.admins for select using (true);

create policy "ver niveles" on public.levels for select using (true);
create policy "admin niveles" on public.levels for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "ver victors" on public.records for select using (true);
create policy "admin victors" on public.records for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "ver extras" on public.player_meta for select using (true);
create policy "admin extras" on public.player_meta for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "ver mis envíos" on public.submissions for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "enviar récord" on public.submissions for insert to authenticated with check (user_id = auth.uid() and status = 'pending' and mod_note is null);
create policy "admin revisa récords" on public.submissions for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "ver niveles enviados" on public.level_submissions for select using (status = 'accepted' or user_id = auth.uid() or public.is_admin());
create policy "enviar nivel" on public.level_submissions for insert to authenticated with check (user_id = auth.uid() and status = 'pending' and mod_note is null and approved_at is null);
create policy "admin revisa niveles" on public.level_submissions for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin borra niveles" on public.level_submissions for delete to authenticated using (public.is_admin());

create policy "ver baneos" on public.bans for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "admin banea" on public.bans for insert to authenticated with check (public.is_admin());
create policy "admin desbanea" on public.bans for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "mis notificaciones" on public.notifications for select to authenticated using (user_id = auth.uid());
create policy "marcar leídas" on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 5. PERMISOS ---------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.admins, public.levels, public.records, public.records_pub, public.player_meta, public.level_submissions to anon, authenticated;
grant select on public.submissions, public.bans, public.notifications to authenticated;
grant insert, update, delete on public.levels, public.records, public.player_meta to authenticated;
grant insert, update on public.submissions to authenticated;
grant insert, update, delete on public.level_submissions to authenticated;
grant insert, update on public.bans to authenticated;
grant update (bio, avatar_url, links) on public.profiles to authenticated;
grant update (is_read) on public.notifications to authenticated;
grant execute on all functions in schema public to anon, authenticated;
