# Fase 2 — Lista unificada, altas y movimientos atómicos, avisos de Discord

**Estado (31/12/2026): desplegada.** Migración `fase2_unified_list_atomic_ops` aplicada en producción, PR #1 fusionado en `main` (commit `7475bee`) y frontend publicado en GitHub Pages. Token de Discord movido a Vault; **rotación pendiente** (ver `docs/security/discord-token-vault.md`).

## Qué cambia
1. **Altas y movimientos atómicos.** `create_level_at` y `move_level_at` insertan/mueven y reordenan en una sola transacción, con bloqueo de tabla y comprobación de `is_admin()`. Sustituyen al flujo anterior de dos llamadas (insert + reordenado), que podía dejar un nivel a medias.
2. **Avisos de Discord con la numeración unificada.** `announce_level` y `announce_move` numeran igual que la web (lista principal primero, después Lista +).
3. **Puntos en los avisos solo para Extreme e Insane**, calculados con `score_pos` (puesto de puntuación), no con la posición. Los niveles de Easy, Medium y Hard no muestran puntos.
4. **Lunas en los avisos** para Easy, Medium y Hard (1, 2 y 3 lunas), tanto en la lista principal como en la Lista +. El cálculo de puntos no cambia.
5. **`set_level_order` sin EXECUTE para `PUBLIC` ni `anon`.** Sigue disponible para `authenticated` y protegida por `is_admin()`. Ninguna función vigente la llama.
6. **Cliente (`app.js`)**: lunas por dificultad también en la lista principal (Easy, Medium y Hard no quedan bloqueados); formulario de Lista + con posición unificada y rango calculado (sin 108–113 fijos).

Decisiones que se mantienen: no se compactan los huecos de `pos`; `score_pos` solo cuenta Extreme e Insane; no se toca AUTO_AR ni la sincronización con AREDL; no se modifican ni eliminan registros; no se empieza la integración con GDDL.

## Archivos
| Archivo | Para qué |
|---|---|
| `atomic-level-ops.sql` | Fuente de `create_level_at` y `move_level_at`. |
| `announce-functions.sql` | Fuente de `announce_level` y `announce_move` (versión nueva completa). |
| `build_apply.py` | Genera los scripts de aplicación y rollback a partir de los dos archivos anteriores. Hay que volver a ejecutarlo tras cualquier cambio en ellos. |
| `fase2-apply.sql` / `fase2-apply-prod.sql` | Aplicación. La versión `-prod` va envuelta en `begin; … commit;`. **No ejecutados en producción.** |
| `fase2-rollback.sql` / `fase2-rollback-prod.sql` | Rollback. |
| `staging/` | Staging local (PostgreSQL 16 + PostgREST 12.2.3): réplica de funciones, ACL y RLS de producción, y pruebas SQL y HTTP. `run-staging.sh` lo reconstruye todo. |
| `RLS-audit.md` | Qué políticas y privilegios de producción no están en staging, y verificaciones antes del despliegue. |
| `RIESGOS-SUPABASE.md` | Riesgos que quedan por no probar contra un proyecto Supabase real, y cómo mitigarlos. |
| `../security/discord-token-vault.md` | Procedimiento para sacar el token de Discord de `app_config` y guardarlo en Vault. Incluye `vault-discord-token.sql` y su rollback. **No aplicado.** |
| `tests-local.sql`, `tests-hardening.sql`, `tests-concurrency.sh` | Huecos en `pos`, invariantes, atomicidad, validaciones y concurrencia (réplica local). |
| `visual/`, `test_fase2.js` | Lógica del cliente y pruebas visuales con Chrome. |
| `announce-notes.md` | Comportamiento de los avisos antes y después. |

`tests-apply.sql` (versión anterior de las pruebas de avisos, sobre funciones simplificadas) se ha retirado: sus comprobaciones están en `staging/`, que usa las definiciones reales de producción.

## Verificación
Todo se reproduce con `docs/fase2/staging/run-staging.sh`, que termina con código 0 y `ROLLBACK_OK`.

| Suite | Resultado |
|---|---|
| Avisos y puntuación (SQL, rol `authenticated`, funciones reales de producción) T1–T13 | 13/13 |
| Vault: fallback, prioridad, permisos y no envío sin token V1–V5 (valores falsos) | 5/5 |
| PostgREST 12.2.3 real (HTTP): mapeo `p_*`, permisos por rol, RLS P1–P29 | 29/29 |
| Rollback en copia del staging: definiciones y permisos iguales al original | OK |
| Lógica del cliente (`test_fase2.js`) | OK (anterior a los cambios de lunas; el cliente no cambió en esta ronda) |
| Visual con Chrome (`visual_test.py`) | 29/29 (anterior a esta ronda) |
| Réplica local: huecos, invariantes, atomicidad (`tests-local.sql`) | 13/13 (anterior) |
| Validaciones y permisos locales (`tests-hardening.sql`) | 3/3 (anterior) |
| Concurrencia con dos sesiones (`tests-concurrency.sh`) | OK (anterior) |

**Control negativo:** con la lógica antigua de producción, T1b falla (muestra puntos a un nivel fácil de la lista principal), así que las pruebas detectan el problema.

### Qué es staging y qué no
- Base `zcl_stg` creada desde la réplica migrada. Las funciones de avisos, `is_admin`, `_level_points`, `_discord_send` y `set_level_order` coinciden con producción por hash normalizado, y sus permisos (ACL) también.
- Políticas y RLS de las 6 tablas principales (`levels`, `records`, `profiles`, `admins`, `app_config`, `levels_migration_backup`) coinciden con producción por hash. **El resto de tablas con RLS no está replicado** (ver `RLS-audit.md`).
- Se simulan `auth.uid()` (lee `sub` del JWT), `net.http_post` (captura en `test_sent`, sin red) y Vault (stub en claro, solo staging).
- `stg.conf` y `00-setup.sql` contienen una contraseña y un secreto JWT **solo para este entorno local**. No reutilizar.

### Hallazgos durante la verificación
- Las funciones de avisos de producción **no coincidían** con las réplicas anteriores (los puntos se calculaban con el contador unificado, y el "top 150" usaba toda la lista principal). Se reescribieron completas en lugar de parchearlas por texto.
- `announce_*` y `_discord_send` tenían EXECUTE para `PUBLIC` en staging; se igualó a producción.
- En staging, `submissions` tiene escritura para `authenticated` sin RLS, a diferencia de producción (ver `RLS-audit.md` §4).

## Cambios en el cliente (`app.js`)
- Alta (`POST /levels`): `rpc/create_level_at` y después `rpc/announce_level`.
- Movimiento (`PUT levels/move`): `rpc/move_level_at`. El aviso `rpc/announce_move` usa `from` en numeración unificada.
- Lunas: `board()` y `GET levels` dan lunas por dificultad (`MOONS`) a cualquier nivel completado. Los puntos solo salen de `score_pos` para Extreme e Insane.
- Formulario de Lista +: el rótulo muestra `1–N` según el número real. El servidor aplica la misma regla: vacío o 0 = final.
- Vista previa de "Mover" (admin): puntos antes y después solo para Extreme e Insane.
- **AUTO_AR y AREDL: sin cambios.** `aredlPlan`, `PUT levels/aredl` y la sincronización son idénticos a `main` (comprobado por hash).
- Se han eliminado las llamadas a `rpc/set_level_order` del cliente.

## Avisos de Discord
- Numeración: `n` = puesto en la posición unificada (igual que la web).
- Puntos de Extreme/Insane: `_level_points(score_pos)`, la misma fórmula que la web.
- Lunas: Easy 1, Medium 2, Hard 3, en lista principal y Lista +.
- Movimientos: el puesto de puntuación anterior se calcula con los demás niveles (que no cambian al mover uno).
- Entradas y salidas del top 150 usan el puesto de puntuación (solo Extreme e Insane).

## Permisos (producción, solo lectura)
- `announce_level` y `announce_move`: sin EXECUTE para `PUBLIC` ni `anon`.
- `set_level_order`: sin EXECUTE para `PUBLIC` ni `anon` tras aplicar; `authenticated` conserva el acceso y `is_admin()` lo limita.
- `create_level_at` y `move_level_at` (nuevas): `authenticated` y el propietario. Sin `PUBLIC` ni `anon`.
- `fase2_function_backup`: RLS activado y sin permisos para `anon`, `authenticated` ni `service_role`.
- Ninguna función de producción referencia `set_level_order` en su código (comprobado con `prosrc`).

## Procedimiento de aplicación (requiere aprobación)
1. Copia de seguridad de `levels` y `profiles` desde el panel de Supabase.
2. Tomar el registro de RLS y privilegios de `RLS-audit.md` §5 (solo lectura).
3. Comprobar que no hay altas ni movimientos de administración en curso.
4. Ejecutar **`fase2-apply-prod.sql`** en el SQL editor (una sola transacción; si algo falla, no queda nada aplicado).
5. Desplegar `app.js` **en la misma ventana**. Mientras el cliente antiguo esté activo, sus altas en la lista principal duplican posiciones (ver "Aviso urgente").
6. Repetir el registro del paso 2 y comparar. Debe ser idéntico salvo `set_level_order` y las funciones nuevas.
7. Prueba con un administrador: una alta y un movimiento de prueba, y revisar el mensaje en Discord.

## Rollback (requiere aprobación)
1. Revertir `app.js` a la versión anterior.
2. Ejecutar **`fase2-rollback-prod.sql`**. Restaura `announce_*` desde `fase2_function_backup`, elimina `create_level_at` y `move_level_at`, y vuelve a dar EXECUTE a `PUBLIC` y `anon` sobre `set_level_order`. Comprueba que las definiciones coinciden con el respaldo. La tabla de respaldo se conserva.
3. Probado en copia del staging: las funciones de avisos vuelven con el mismo hash que producción y los permisos quedan como antes.

## Aviso urgente (existe en `main` antes de esta PR)
El cliente de `main` inserta los niveles principales con `pos: group.length + 1`. Tras la Fase 1, eso asigna 108 y colisiona con la primera Lista +. **Hasta el despliegue, cada alta principal con el cliente actual duplica posiciones.** Esta PR lo corrige.

## Token de Discord
El token del bot sigue en claro en `app_config.discord_bot_token`. **No se ha rotado ni movido.** El procedimiento está en `docs/security/discord-token-vault.md`: primero se prepara la migración y el Vault, luego se rota el token en el portal de Discord y se actualiza el secreto, y por último se borra la fila de `app_config`. Cada paso que toca producción o Discord requiere tu aprobación explícita.

## Limitaciones pendientes
1. **Sin proyecto Supabase real.** Las pruebas de PostgREST son sobre PostgreSQL 16 y PostgREST 12.2.3 locales. Ver `RIESGOS-SUPABASE.md`.
2. **RLS parcial** en staging (ver `RLS-audit.md`).
3. **Discord real no probado**: los mensajes se capturan en `test_sent`. Un fallo de entrega no se ve desde la base de datos.
4. **Vault y Edge Function sin probar** en un entorno real.
5. **Concurrencia**: probada con dos sesiones locales, no con dos administradores reales.
6. **Compactación de `pos`**: no se hace (decisión tomada).
7. **`set_level_order`** queda para `authenticated`, protegida por `is_admin()` dentro de la función.
8. **Otras funciones `SECURITY DEFINER`** ejecutables por `anon` o `authenticated`, y la protección de contraseñas filtradas desactivada: fuera de esta fase.
9. **`img/secreto.png`** está versionado en el repositorio. No se ha abierto; conviene revisarlo.
