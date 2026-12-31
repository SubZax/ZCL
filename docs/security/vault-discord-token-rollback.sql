-- Rollback de vault-discord-token.sql: devuelve _discord_send a su definición original (lee app_config).
-- ESTADO: preparado, NO ejecutado. Ejecutar solo si hay que volver atrás, antes de borrar la fila de app_config.
-- Antes de ejecutarlo, asegúrate de que app_config.discord_bot_token sigue existiendo y es válido.

create or replace function public._discord_send(payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare wh text; tk text; ch text; site text;
begin
  select value into wh from public.app_config where key = 'discord_webhook';
  select value into tk from public.app_config where key = 'discord_bot_token';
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

drop function if exists public.discord_bot_token_for_service();
drop function if exists public._discord_bot_token();
