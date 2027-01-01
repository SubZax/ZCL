# Token del bot de Discord: traslado a Vault y rotación

**Estado (31/12/2026):**
- Hecho en producción: fases A y B (sin rotar). El token está en Vault (`discord_bot_token`, copiado dentro de la base de datos con `vault.create_secret`, sin mostrar el valor; comprobado idéntico a `app_config`). `_discord_bot_token()` lee Vault y cae a `app_config` si Vault falla. `_discord_send` y la función Edge `discord-bot` v4 leen el token por `_discord_bot_token()` / `discord_bot_token_for_service()`.
- Pendiente (requiere al propietario del Discord Developer Portal): **fase C, rotar el token**, y después fase D, borrar la fila de `app_config`. Hasta entonces el token antiguo sigue en `app_config` como respaldo y sigue siendo válido.
- Desviación respecto al principio 2: el valor no pasó por el chat ni por el panel; se copió en el servidor con una consulta sin literales. Queda registrado aquí.

## Qué se guarda hoy y dónde
- `app_config.discord_bot_token`: token del bot en texto plano. Lo leen `_discord_send` (avisos de Fase 2 y de la Fase 1) y la función Edge `discord-bot` (comandos `/enviar` y diagnóstico).
- `app_config.discord_channel_id`, `discord_public_key` y `site_url`: no son secretos y se quedan en `app_config`.
- Supabase Vault está instalado (`supabase_vault 0.3.2`). `vault.decrypted_secrets` existe.
- El token **no** aparece en el repositorio ni en este documento. No se debe pegar en el chat, en el repositorio ni en el historial del SQL editor.

## Principios
1. El token nunca se escribe en un archivo del repositorio, ni en un mensaje, ni en un comando con el valor a la vista.
2. Introducir el valor en el panel de Supabase (**Project Settings → Vault / Integrations → Vault → New secret**), no con `vault.create_secret(...)` en el SQL editor, para no dejarlo en el historial de consultas.
3. Orden seguro: primero mover el token actual a Vault (sin interrumpir el bot); después rotarlo.
4. Nada se borra hasta que todo funcione desde Vault.

## Qué cambia en el código
- `docs/security/vault-discord-token.sql`: crea `_discord_bot_token()` (Vault con respaldo temporal a `app_config`) y `discord_bot_token_for_service()` (solo `service_role`), y actualiza `_discord_send`. El resto del cuerpo de `_discord_send` no cambia.
- `docs/security/vault-discord-token-rollback.sql`: vuelve a la definición original.
- Función Edge `discord-bot`: código en `docs/security/edge/discord-bot/index.ts` (versión desplegada 4, `verify_jwt: false`, igual que antes). En `config()` lee el token con `rpc/discord_bot_token_for_service`; si falla, usa `app_config`. La función sigue usando la clave secreta de Supabase que ya tiene.

## Procedimiento

### Fase A — preparación (sin cambios visibles)
1. Copia de seguridad lógica de `app_config` **sin** el valor del token (solo claves y longitudes).
2. Aprobación y ejecución de `vault-discord-token.sql` en el SQL editor. Hasta crear el secreto, `_discord_send` sigue usando `app_config`.
3. Desplegar la nueva versión de la función Edge `discord-bot` y comprobar con `?accion=diagnostico`: debe mostrar `discord_bot_token: guardado` y `token_del_bot: válido`. No muestra claves.

### Fase B — mover el token a Vault (sin rotar)
4. En el panel de Vault: **New secret** con nombre `discord_bot_token` y descripción "Token del bot de Discord". Pegar el valor actual desde el panel de Discord o desde `app_config` **sin mostrarlo** (usar el campo de copiar y pegar del panel de Supabase).
5. Comprobar sin mostrar el valor:
   ```sql
   select name, length(decrypted_secret) as longitud from vault.decrypted_secrets where name = 'discord_bot_token';
   select public._discord_bot_token() is not null as token_disponible;
   ```
   La longitud debe coincidir con la de `app_config` (72 caracteres en la revisión actual).

### Fase C — rotar el token
6. En el **Discord Developer Portal → Bot → Reset Token**. Discord muestra el nuevo token una sola vez y **el anterior deja de funcionar al instante**. Copiarlo directamente.
7. En el panel de Vault, editar el secreto `discord_bot_token` y pegar el nuevo valor. Hacerlo de inmediato: el bot estará caído solo unos segundos o minutos.
8. Comprobar con `?accion=diagnostico` (token válido) y con una comprobación controlada de administrador (ver punto 10).

### Fase D — limpieza
9. Cuando el bot funcione con el token de Vault, borrar la fila antigua. Solo después de comprobar el punto 10:
   ```sql
   delete from public.app_config where key = 'discord_bot_token';
   ```
10. Comprobación final sin producción: `select public._discord_bot_token() is not null;` debe ser `true` **sin** la fila de `app_config`. Una comprobación real de avisos requiere que un administrador haga una acción de prueba con tu aprobación; no se hace de forma automática.

## Si el token se expuso
Si el valor anterior se ha visto fuera de Supabase (chat, capturas, historial), tratarlo como comprometido: rotar en Discord igualmente y revisar los mensajes enviados desde el bot en el canal de avisos.

## Revisión de la imagen versionada
El repositorio contiene `img/secreto.png`. No se ha abierto para este procedimiento. Revisada el 31/12/2026: es el icono de la web (128×128 px, sin texto ni credenciales). No requiere cambios.

## Rollback
1. Si el bot deja de funcionar tras el punto 7: pegar de nuevo el token anterior **solo si** no se ha rotado; si ya se rotó, pegar el nuevo token en Vault (el anterior no sirve).
2. Si hay que volver a la configuración original: ejecutar `vault-discord-token-rollback.sql` **antes** del punto 9. Si ya se borró la fila, restaurarla con el token vigente en `app_config`, sin pegarlo en ningún archivo.

## Verificaciones que no modifican producción
- Lectura de longitudes y de existencia (consultas de arriba).
- `?accion=diagnostico` del bot: no muestra claves ni tokens.
- En staging local, `staging/tests-vault-token.sql` prueba la preferencia por Vault, el respaldo y los permisos. Usa valores falsos y una réplica del esquema `vault` (sin cifrado real).
