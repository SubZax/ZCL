-- Traslado del token del bot de Discord a Supabase Vault.
-- ESTADO: preparado, NO ejecutado en producción. Requiere aprobación explícita.
-- No contiene ningún token. Ver discord-token-vault.md para el procedimiento completo.
--
-- Qué hace:
--  1. _discord_bot_token(): lee el token de Vault. Si aún no existe ahí, usa app_config (transición).
--  2. discord_bot_token_for_service(): la usa la función Edge discord-bot. Solo service_role.
--  3. _discord_send: igual que antes, pero el token sale de _discord_bot_token(). Resto del cuerpo idéntico.
-- No modifica datos. Se puede revertir con vault-discord-token-rollback.sql.

create or replace function public._discord_bot_token() returns text
language plpgsql stable security definer set search_path = public as $$
declare t text;
begin
  begin
    select ds.decrypted_secret into t from vault.decrypted_secrets ds where ds.name = 'discord_bot_token';
  exception when others then
    t := null; -- si Vault no responde, no se pierden los avisos: se usa la copia de transición
  end;
  if t is null then
    -- transición: solo mientras el secreto no esté en Vault. Se borra la fila al final del procedimiento.
    select c.value into t from public.app_config c where c.key = 'discord_bot_token';
  end if;
  return t;
end $$;
revoke all on function public._discord_bot_token() from public, anon, authenticated;

create or replace function public.discord_bot_token_for_service() returns text
language sql stable security definer set search_path = public as $$
  select public._discord_bot_token()
$$;
revoke all on function public.discord_bot_token_for_service() from public, anon, authenticated;
grant execute on function public.discord_bot_token_for_service() to service_role;

-- _discord_send: cuerpo de producción (md5 normalizado ef94fa…) con una sola diferencia: el token.
create or replace function public._discord_send(payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare wh text; tk text; ch text; site text;
begin
  select value into wh from public.app_config where key = 'discord_webhook';
  tk := public._discord_bot_token();
  select value into ch from public.app_config where key = 'discord_channel_id';
  select value into site from public.app_config where key = 'site_url';
  if tk is not null and ch is not null then
    perform net.http_post(
      url := 'https://discord.com/api/v10/channels/' || ch || '/messages',
      body := payload,
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bot ' || tk, 'User-Agent', 'DiscordBot (https://github.com/SubZax/ZCL, 1.0)'),
      timeout_milliseconds := 5000);
  elsif wh is not null then
    perform net.http_post(
      url := wh,
      body := jsonb_strip_nulls(payload || jsonb_build_object('username', 'ZambranoGD List', 'avatar_url', case when site is not null then site || 'img/favicon.png' end)),
      headers := jsonb_build_object('Content-Type', 'application/json', 'User-Agent', 'DiscordBot (https://github.com/SubZax/ZCL, 1.0)'),
      timeout_milliseconds := 5000);
  end if;
exception when others then
  null; -- un fallo de Discord nunca debe impedir crear un nivel
end $$;

-- Verificación (no muestra el token: solo si existe y de dónde sale)
do $$ begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'discord_bot_token') then
    raise notice 'AVISO: aún no hay secreto discord_bot_token en Vault; el token sale de app_config (transición).';
  else
    raise notice 'OK: el token se lee desde Vault.';
  end if;
end $$;
