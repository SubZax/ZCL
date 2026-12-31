# Fase 2 — Auditoría de RLS y permisos (producción frente a staging)

Todo lo de este documento se obtuvo con consultas de solo lectura sobre producción (`iioqkbuujignkjkuuqbt`). No se ha modificado nada.

## 1. Qué está replicado en staging

`staging/12-prod-rls.sql` reproduce lo siguiente. Las comparaciones son por hash:

| Elemento | Producción | Staging | Estado |
|---|---|---|---|
| RLS activado: levels, records, profiles, admins, app_config, levels_migration_backup | sí | sí | Coincide (md5 `bd39514e…`) |
| Políticas: perfiles públicos, editar mi perfil, admins públicos, ver niveles, admin niveles, ver victors, admin victors (7) | sí | sí | Coincide (md5 `1e0c1d06…`) |
| Privilegios de tabla de esas 6 tablas | sí | sí | Coincide (ver §3) |
| Definiciones de `is_admin`, `_level_points`, `_discord_send`, `announce_level`, `announce_move`, `set_level_order` | sí | sí | Coincide (md5 normalizado) |

## 2. Qué NO está replicado en staging

Estas tablas tienen RLS y políticas en producción, pero **no existen en staging** o no se han copiado sus políticas:

| Tabla | RLS en producción | Políticas en producción | Riesgo si no se verifica |
|---|---|---|---|
| `level_submissions` | sí | sí | Permisos de escritura de `authenticated` y lectura de `anon` no probados |
| `submissions` | sí | sí | **En staging tiene permisos de escritura para `authenticated` pero sin RLS** (ver §4) |
| `level_suggestions` | sí | sí | No probado |
| `reports` | sí | sí | No probado |
| `bans` | sí | sí | No probado (afecta a quién puede escribir) |
| `messages`, `dms` | sí | sí | No probado (privacidad entre usuarios) |
| `notifications` | sí | sí | No probado |
| `follows` | sí | sí | No probado |
| `level_favorites`, `level_votes`, `player_meta` | sí | sí | No probado |

Políticas que existen en producción y no se han revisado en esta fase: todas las que pertenecen a las tablas anteriores (lista completa obtenida con `pg_policies`).

**Pendiente:** volcar el esquema completo de producción (`pg_dump --schema-only`, solo lectura) a una base local y comparar. El volcado no se guarda en el repositorio.

## 3. Privilegios de tabla

Producción, en las tablas que sí tenemos a mano:

- `anon`: SELECT en `admins`, `level_submissions`, `levels`, `profiles`, `records`. Sin INSERT, UPDATE ni DELETE.
- `authenticated`: INSERT, UPDATE, DELETE y SELECT en `levels`, `records`, `submissions`, `level_submissions`. SELECT en `profiles` y `admins`.
- Vistas `records_pub` y `level_vote_counts`: `security_invoker = true` (propietario `postgres`). Aplican las RLS de las tablas base.
- Privilegios por defecto de Supabase: los objetos nuevos de `public` reciben permisos amplios para `anon`, `authenticated` y `service_role` **salvo que se revoquen**.

Consecuencia: en producción, la barrera para escribir en `levels` y `records` no es el privilegio de `anon` (no lo tiene), sino RLS: `authenticated` solo escribe si `is_admin()` es verdadero. Las pruebas P23–P27 de staging comprueban esto.

Staging alinea estos privilegios en `12-prod-rls.sql` (se revocó todo y se concedió solo lo anterior). `level_submissions` no existe en la réplica, así que su privilegio no se reproduce.

## 4. Discrepancias conocidas

1. **`submissions` en staging**: tiene privilegio de escritura para `authenticated` y **no tiene RLS**. Un usuario autenticado podría escribir allí en staging y no en producción. No afecta a las pruebas de la Fase 2 (los cambios no tocan `submissions`), pero no debe usarse como prueba de esa tabla.
2. **`admins` legible por `anon`** (política `admins públicos`). Es una decisión de diseño que ya existía; no la cambia esta fase. Conviene confirmarla.
3. **`app_config` y `levels_migration_backup`**: RLS activado y **sin políticas**. Eso bloquea a `anon` y `authenticated`, pero el token de Discord está ahí en claro (ver `docs/security/discord-token-vault.md`).
4. **Funciones `SECURITY DEFINER`**: `create_level_at`, `move_level_at`, `announce_*` y `set_level_order` se ejecutan como propietario y **saltan RLS**. Su única protección es `is_admin()` dentro de la función. Por eso el `is_admin()` interno es obligatorio y se ha mantenido.

## 5. Verificaciones antes del despliegue (solo lectura en producción)

1. Guardar un registro con `pg_policies` (todas las columnas), `pg_class.relrowsecurity` y `information_schema.role_table_grants` de todo `public`. Calcular md5 y guardarlo fuera del repositorio.
2. Repetir el mismo registro después del despliegue. Deben coincidir, porque la Fase 2 no cambia políticas ni privilegios de tabla.
3. Comprobar con `has_function_privilege` que `set_level_order` no tiene EXECUTE para `PUBLIC` ni `anon`, y que `create_level_at` y `move_level_at` no lo tienen tampoco.
4. Con una cuenta de administrador real, una alta y un movimiento de prueba (requiere aprobación porque escribe en producción).
5. Con una cuenta de usuario sin privilegios, intentar un INSERT en `levels` desde el cliente. Debe fallar.

## 6. Recomendación general (fuera del alcance de la Fase 2)

Los avisos del asesor de seguridad muestran 18 funciones `SECURITY DEFINER` ejecutables por `anon` y 22 por `authenticated`, además de la protección de contraseñas filtradas desactivada. No son parte de esta fase; se recomienda revisarlas en una fase aparte.
