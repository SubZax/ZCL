-- Pruebas del traslado del token a Vault en STAGING LOCAL. Valores FALSOS. Todo se revierte (ROLLBACK).
-- Requiere: 00, 10, 11, 12, 13 y docs/security/vault-discord-token.sql aplicados.
\set ON_ERROR_STOP 1
begin;

insert into public.app_config(key, value) values ('discord_channel_id', '123'), ('discord_bot_token', 'FALLBACK-STG-TOKEN')
  on conflict (key) do update set value = excluded.value;
delete from vault.secrets where name = 'discord_bot_token';

do $t$
declare h text; u text;
begin
  -- V1: sin secreto en Vault, el token sale de app_config (transición)
  perform public._discord_send('{"content":"v1"}'::jsonb);
  select headers->>'Authorization', url into h, u from public.test_sent order by id desc limit 1;
  if h is distinct from 'Bot FALLBACK-STG-TOKEN' or u not like '%/channels/123/messages' then
    raise exception 'FAIL V1: % %', h, u; end if;
  raise notice 'PASS V1: sin Vault, _discord_send usa app_config (transición)';

  -- V2: con secreto en Vault, Vault tiene prioridad
  perform vault.create_secret('VAULT-STG-TOKEN', 'discord_bot_token', 'staging');
  perform public._discord_send('{"content":"v2"}'::jsonb);
  select headers->>'Authorization' into h from public.test_sent order by id desc limit 1;
  if h is distinct from 'Bot VAULT-STG-TOKEN' then raise exception 'FAIL V2: %', h; end if;
  raise notice 'PASS V2: con secreto en Vault, _discord_send usa Vault';

  -- V3: el servicio (service_role) puede leer el token; anon y authenticated no
  set local role service_role;
  if public.discord_bot_token_for_service() is distinct from 'VAULT-STG-TOKEN' then
    raise exception 'FAIL V3a: service_role no obtiene el token'; end if;
  raise notice 'PASS V3a: service_role obtiene el token (no se muestra)';
  reset role;

  set local role anon;
  begin
    perform public.discord_bot_token_for_service();
    raise exception 'FAIL V3b: anon pudo ejecutar discord_bot_token_for_service';
  exception when insufficient_privilege then
    raise notice 'PASS V3b: anon no puede ejecutar discord_bot_token_for_service';
  end;
  begin
    perform public._discord_bot_token();
    raise exception 'FAIL V3c: anon pudo ejecutar _discord_bot_token';
  exception when insufficient_privilege then
    raise notice 'PASS V3c: anon no puede ejecutar _discord_bot_token';
  end;
  reset role;

  set local role authenticated;
  begin
    perform public.discord_bot_token_for_service();
    raise exception 'FAIL V3d: authenticated pudo ejecutar discord_bot_token_for_service';
  exception when insufficient_privilege then
    raise notice 'PASS V3d: authenticated no puede ejecutar discord_bot_token_for_service';
  end;
  reset role;

  -- V4: app_config no es legible para anon (RLS sin políticas): 0 filas, no error
  set local role anon;
  begin
    if (select count(*) from public.app_config) <> 0 then raise exception 'FAIL V4: anon lee app_config'; end if;
  exception when insufficient_privilege then null; end;
  reset role;
  raise notice 'PASS V4: anon no puede leer app_config (sin privilegio; o 0 filas por RLS)';

  -- V5: sin ningún token, _discord_send no envía nada (no falla)
  delete from vault.secrets where name = 'discord_bot_token';
  delete from public.app_config where key = 'discord_bot_token';
  delete from public.app_config where key = 'discord_webhook'; -- sin webhook de respaldo: no debe quedar nada que enviar
  perform public._discord_send('{"content":"v5"}'::jsonb);
  if (select count(*) from public.test_sent where body->>'content' = 'v5') <> 0 then
    raise exception 'FAIL V5: envió sin token'; end if;
  raise notice 'PASS V5: sin token, _discord_send no envía ni falla';
end $t$;

rollback;
