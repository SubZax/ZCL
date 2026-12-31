# Fase 2 — Riesgos que quedan por no haber probado contra un proyecto Supabase real

Las pruebas de Fase 2 corren en PostgreSQL 16 y PostgREST 12.2.3 locales, con roles y funciones simulados (`staging/00-setup.sql`, `13-vault-stub.sql`). No se ha usado ningún proyecto Supabase real. Este documento separa lo que queda expuesto y cómo mitigarlo sin tocar producción.

## Riesgos concretos

| # | Riesgo | Qué podría pasar | Probabilidad / impacto | Mitigación sin tocar producción |
|---|---|---|---|---|
| 1 | **Versión y configuración de PostgREST.** Supabase usa su propia versión detrás de su gateway, con `db-schemas`, `max-rows` y `db-pre-request` propios. | Un parámetro `p_*` se mapea de forma distinta, o el límite de filas altera una respuesta. | Baja / alta | Probar en una rama de Supabase o con `supabase start` en local, y comparar la versión real con `tests-postgrest.py`. |
| 2 | **`auth.uid()` y JWT.** Staging lee el claim `sub` de `request.jwt.claims`. Supabase usa su propia implementación y, según el proyecto, claves asimétricas. | Las comprobaciones `is_admin()` funcionarían distinto con un token real (por ejemplo, un token caducado o de otro emisor). | Media / alta | Crear un usuario de prueba **solo en una rama** y probar con su JWT real. |
| 3 | **Roles y privilegios por defecto.** Staging crea `anon`, `authenticated`, `service_role` y `authenticator`. Producción tiene sus propios roles y `ALTER DEFAULT PRIVILEGES`. | Un permiso que aquí se concede o se deniega no coincide en producción. | Media / media | Volcar el esquema de producción con `pg_dump --schema-only` (solo lectura) y cargarlo en local; guardar el volcado fuera del repositorio. |
| 4 | **Bloqueos y tiempo de espera.** `create_level_at` y `move_level_at` toman `SHARE ROW EXCLUSIVE` sobre `levels`. Algunos roles tienen `statement_timeout` de 120 s. El pooler (Supavisor, modo transacción) cambia cómo se reutilizan las conexiones. | Una alta espera a otra escritura y supera el tiempo de espera, o queda bloqueada. | Baja / media | En la rama, lanzar dos altas concurrentes desde dos clientes. Medir la espera. |
| 5 | **RLS no replicado** (ver `RLS-audit.md`). | Una política de otra tabla bloquea o permite algo que aquí no se prueba. | Media / alta | Volcado del esquema y comparación de políticas (ver riesgo 3). |
| 6 | **Discord no probado de verdad.** `net.http_post` es asíncrono y en staging se captura en `test_sent`. Un error de Discord no se ve desde la base de datos. | Los avisos fallan en silencio en producción. Las pruebas pasan igual. | Media / media | En la rama, apuntar el webhook a un canal de pruebas y comprobar la entrega. En producción, un mensaje de prueba solo con aprobación. |
| 7 | **Vault.** El stub de staging guarda el token en claro. El Vault real cifra con pgsodium y su vista `decrypted_secrets` requiere privilegios. | `_discord_bot_token()` no puede leer el secreto (permiso denegado) y el bot deja de enviar. | Media / alta | En la rama, crear el secreto con `vault.create_secret` y ejecutar `tests-vault-token.sql` adaptado al Vault real. |
| 8 | **Edge Function `discord-bot` sin desplegar.** El cambio a `discord_bot_token_for_service` no se ha probado en Deno. | Las interacciones del bot fallan si el RPC no está concedido a `service_role`. | Media / alta | Desplegar en la rama y probar `?accion=diagnostico` y una interacción. |
| 9 | **Permisos por defecto de Supabase en objetos nuevos.** La fase crea funciones y una tabla de respaldo. | La tabla de respaldo queda accesible para `anon` si no se revoca bien. | Baja / alta | Ya está revocada en `build_apply.py`. Verificar después de aplicar con `information_schema.role_table_grants`. |
| 10 | **Concurrencia real.** Probada con dos sesiones locales, no con administradores en paralelo. | Dos altas simultáneas reciben la misma posición. | Baja / media | `create_level_at` bloquea la tabla; probar con dos clientes en la rama. |

## Mitigaciones, por orden de coste

1. **Lectura de producción (sin riesgo):** comparar políticas, privilegios y funciones con md5 antes y después (`RLS-audit.md` §5). No requiere aprobación.
2. **Copia local del esquema (sin escribir en producción):** `pg_dump --schema-only` con una cuenta de solo lectura, cargado en local. Solo el usuario puede hacerlo desde su máquina, porque requiere su cadena de conexión.
3. **`supabase start` en local:** levanta el stack real (PostgREST, GoTrue, roles de Supabase). Necesita Docker en la máquina del usuario, que en este entorno no está disponible. Es la mitigación de mayor fidelidad sin tocar producción.
4. **Rama de Supabase:** copia aislada del proyecto. Permite probar `discord-bot`, Vault, JWT real y concurrencia. Requiere plan Pro. Crear o usar una rama requiere aprobación.
5. **Mensaje de prueba en Discord:** solo a un canal de pruebas, desde la rama.

## Lo que no se puede mitigar sin aprobación

- Crear un proyecto o una rama.
- Crear el secreto en Vault, rotar el token de Discord y desplegar la Edge Function (ver `docs/security/discord-token-vault.md`).
- Escribir en producción para probar altas o movimientos.
