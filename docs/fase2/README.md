# Fase 2 — Lista unificada, altas y movimientos atómicos, avisos de Discord

**Estado: lista para revisión. NO aplicada en producción. Sin merge ni despliegue.**

## Qué cambia
1. **Altas y movimientos atómicos.** `create_level_at` y `move_level_at` insertan/mueven y reordenan en una sola transacción, con bloqueo de tabla y comprobación de `is_admin()`. Sustituyen al antiguo flujo de dos llamadas (insert + reordenado), que podía dejar un nivel a medias.
2. **Avisos de Discord con la numeración unificada.** `announce_level` y `announce_move` numeran igual que la web (lista principal primero, después Lista +).
3. **Puntos en los avisos solo para Extreme e Insane**, calculados con `score_pos` (el puesto de puntuación), no con la posición. Los niveles de la lista principal de Easy, Medium y Hard no muestran puntos. Los de la Lista + muestran lunas.
4. **`set_level_order` sin EXECUTE para `PUBLIC` ni `anon`.** Sigue disponible para `authenticated` y protegida por `is_admin()`. Ninguna función vigente la llama desde el cliente.
5. **Cliente (`app.js`)**: lunas por dificultad también en la lista principal (sin bloquear Easy, Medium ni Hard); formulario de Lista + con posición unificada y rango calculado (sin 108–113 fijos); filtros por dificultad en la lista de administración.

Decisiones que se mantienen: no se compactan los huecos de `pos`; `score_pos` solo cuenta Extreme e Insane; no se toca AUTO_AR ni la sincronización con AREDL; no se modifican ni eliminan registros.

## Archivos
| Archivo | Para qué |
|---|---|
| `atomic-level-ops.sql` | Fuente de `create_level_at` y `move_level_at`. |
| `announce-functions.sql` | Fuente de `announce_level` y `announce_move` (versión nueva completa). |
| `build_apply.py` | Genera los scripts de aplicación y rollback a partir de los archivos anteriores. |
| `fase2-apply.sql` / `fase2-apply-prod.sql` | Aplicación. La versión `-prod` va envuelta en `begin; … commit;`. **No ejecutados en producción.** |
| `fase2-rollback.sql` / `fase2-rollback-prod.sql` | Rollback. |
| `staging/` | Entorno de staging local (PostgreSQL 16 + PostgREST 12.2.3), pruebas SQL y HTTP, y `run-staging.sh` que reproduce todo. |
| `tests-local.sql`, `tests-hardening.sql`, `tests-concurrency.sh` | Pruebas de huecos en `pos`, invariantes, atomicidad, validaciones y concurrencia (réplica local). |
| `visual/` | Pruebas visuales con Chrome y mock de Supabase, y pruebas de lógica del cliente. |
| `announce-notes.md` | Comportamiento de los avisos antes y después. |

`tests-apply.sql` (versión anterior de las pruebas de avisos, sobre funciones simplificadas) se ha retirado: sus comprobaciones quedan cubiertas por `staging/`, que usa las definiciones reales de producción.

## Verificación
Todo se ejecuta con `docs/fase2/staging/run-staging.sh` (staging local) y las demás suites.

| Suite | Resultado |
|---|---|
| Avisos y puntuación (SQL, rol `authenticated`, funciones reales de producción) | 10/10 |
| PostgREST 12.2.3 real (HTTP): permisos por rol y mapeo `p_*` | 22/22 |
| Rollback en copia del staging: definiciones y permisos idénticos al original | OK |
| Lógica del cliente (`test_fase2.js`) | OK |
| Visual con Chrome (`visual_test.py`) | 29/29 |
| Réplica local: huecos, invariantes, atomicidad (`tests-local.sql`) | 13/13 |
| Validaciones y permisos locales (`tests-hardening.sql`) | 3/3 |
| Concurrencia con dos sesiones (`tests-concurrency.sh`) | OK |

**Control negativo:** las pruebas de avisos se ejecutaron también con la lógica antigua de producción y fallan (la lógica antigua muestra puntos a un nivel fácil de la lista principal), así que sí detectan el problema.

### Staging (lo que se ha validado y lo que no)
- Base `zcl_stg` creada desde la réplica migrada. Las 6 funciones afectadas coinciden con producción por hash normalizado (sin `\r`), y sus permisos (ACL) son los mismos que en producción.
- Se simulan `auth.uid()` (lee el claim `sub` del JWT), `net.http_post` (captura los mensajes en `test_sent`, sin red) y `app_config` con solo el webhook de staging.
- Las tablas tienen los permisos por defecto de Supabase. **RLS no se replica**: las pruebas de RLS siguen pendientes.
- Los archivos `stg.conf` y `00-setup.sql` contienen una contraseña y un secreto JWT **solo para este entorno local**. No se deben reutilizar en ningún otro sitio.

### Hallazgos durante la verificación
- Las funciones de avisos reales de producción **no coincidían** con las réplicas usadas antes (los puntos se calculaban con el contador unificado y el "top 150" usaba toda la lista principal). Por eso se reescribieron completas en lugar de parchearlas por texto.
- En el staging, el permiso de `announce_*` y de `_discord_send` quedaba abierto a `PUBLIC`; se igualó a producción.

## Cambios en el cliente (`app.js`)
- Alta (`POST /levels`): una llamada `rpc/create_level_at`, después `rpc/announce_level`.
- Movimiento (`PUT levels/move`): una llamada `rpc/move_level_at`. El aviso `rpc/announce_move` usa el `from` en numeración unificada.
- Lunas: `board()` y `GET levels` dan lunas por dificultad (`MOONS`) a cualquier nivel completado, en la lista principal o en la Lista +. Los puntos solo salen de `score_pos` para Extreme e Insane.
- Formulario de Lista +: el rótulo muestra `1–N` según el número real de niveles. El servidor aplica la misma regla: vacío o 0 = final, negativo = inicio de la Lista +.
- Vista previa de "Mover" (admin): muestra los puntos antes y después solo para Extreme e Insane, con la misma regla que el servidor.
- **AUTO_AR y AREDL: sin cambios.** `aredlPlan`, el `PUT levels/aredl`, la revisión automática al abrir el panel y el botón de sincronización son idénticos a `main` (comprobado por hash).
- Se han eliminado las llamadas a `rpc/set_level_order` del cliente (ya no había).

## Avisos de Discord
- Numeración: `n` = puesto de la posición unificada (igual que la web).
- Puntos de un Extreme/Insane: `_level_points(score_pos)`, la misma fórmula que la web.
- Movimientos: el puesto de puntuación de antes se calcula con el orden de los demás niveles (que no cambia al mover uno): los Extreme/Insane que estaban por delante en la posición anterior. Así se evita usar la posición en lugar de la puntuación.
- Entradas y salidas del top 150 se calculan con el puesto de puntuación (solo Extreme e Insane).
- Los mensajes no cambian de formato salvo los puntos.

## Permisos (producción, solo lectura)
- `announce_level` y `announce_move`: sin EXECUTE para `PUBLIC` ni `anon`. Tras la aplicación, igual para `set_level_order`.
- `create_level_at` y `move_level_at` (nuevas): `authenticated` y el propietario. Sin `PUBLIC` ni `anon`.
- `fase2_function_backup`: RLS activado y sin permisos para `anon`, `authenticated` ni `service_role`.
- Ninguna función de producción referencia `set_level_order` en su código (comprobado con `prosrc`).

## Procedimiento de aplicación (requiere aprobación)
1. Copia de seguridad de `levels` y `profiles` desde el panel de Supabase.
2. Comprobar que no hay altas ni movimientos de administración en curso.
3. En el SQL editor, pegar y ejecutar **`fase2-apply-prod.sql`** (una sola transacción). Si algo falla, no queda nada aplicado.
4. Desplegar `app.js` **en la misma ventana**. Mientras el cliente antiguo esté activo, sus altas en la lista principal siguen duplicando posiciones (ver "Aviso urgente").
5. Comprobación con un administrador: una alta y un movimiento de prueba, y revisar el mensaje en Discord.

## Rollback (requiere aprobación)
1. Revertir `app.js` a la versión anterior.
2. En el SQL editor, ejecutar **`fase2-rollback-prod.sql`**. Restaura `announce_*` desde `fase2_function_backup`, elimina `create_level_at` y `move_level_at`, y vuelve a dar EXECUTE a `PUBLIC` y `anon` sobre `set_level_order`. Comprueba que las definiciones coinciden con el respaldo. La tabla de respaldo se conserva.
3. Comprobado en copia del staging: las funciones de avisos vuelven con el mismo hash que producción y los permisos quedan como antes.

## Aviso urgente (existe en `main` antes de esta PR)
El cliente de `main` inserta los niveles principales con `pos: group.length + 1`. Tras la Fase 1, eso asigna 108 y colisiona con la primera Lista +. **Hasta el despliegue, cada alta principal con el cliente actual duplica posiciones.** Esta PR lo corrige.

## Limitaciones pendientes
1. **Staging de Supabase no disponible.** La prueba de PostgREST es sobre PostgreSQL 16 y PostgREST 12.2.3 locales. Supabase aloja su propio PostgREST detrás de su gateway y su versión puede diferir. Falta una prueba en un proyecto de Supabase dedicado (ramas requieren plan Pro; crear un proyecto requiere aprobación).
2. **RLS no replicado** en staging: las pruebas no cubren políticas de tablas.
3. **Discord real no probado**: los mensajes se capturan en `test_sent`.
4. **Concurrencia**: probada con dos sesiones locales; no con dos administradores reales.
5. **Puntos en los avisos de movimiento** dependen del orden de los demás niveles (uso de `ORDER BY pos, id`). Es correcto mientras `pos` mantenga el orden unificado (siempre se cumple con los RPC nuevos y con los huecos, que no alteran el orden).
6. **Niveles de lunas en la lista principal** no muestran las lunas en el aviso de alta ni de movimiento (no se pidió). Se pueden añadir si se aprueba.
7. **`set_level_order`** sigue disponible para `authenticated` (no se revocó porque lo pediste así); su protección es `is_admin()` dentro de la función.
8. **Compactación de `pos`**: no se hace (decisión tomada).
9. **Bot de Discord y token**: el token del bot sigue en claro en `app_config`. Se recomienda rotarlo; no se ha hecho.
