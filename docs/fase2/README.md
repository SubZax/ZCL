# Fase 2 — Atomicidad y avisos unificados (PARA REVISIÓN, NO APLICADO EN PRODUCCIÓN)

## Qué contiene
| Archivo | Para qué |
|---|---|
| `atomic-level-ops.sql` | Funciones `create_level_at` y `move_level_at` (una transacción por operación). Fuente de `fase2-apply.sql`. |
| `fase2-apply.sql` | **Script para producción** (sin BEGIN/COMMIT; ejecutar dentro de una transacción). Genera respaldo, crea las funciones atómicas y actualiza `announce_level` / `announce_move` a numeración unificada. |
| `fase2-rollback.sql` | **Rollback**: restaura `announce_*` desde el respaldo guardado por `fase2-apply.sql`, elimina las funciones atómicas y verifica que las definiciones coinciden con el respaldo. |
| `build_apply.py` | Genera los dos scripts anteriores a partir de `atomic-level-ops.sql` y de las sustituciones verificadas. |
| `tests-apply.sql` | Pruebas locales de aplicación, permisos, validaciones, avisos y rollback (8 comprobaciones). |
| `tests-local.sql` | Pruebas locales de huecos en `pos`, invariantes y atomicidad con fallos inyectados (13 comprobaciones). |
| `announce-notes.md` | Comportamiento de los avisos antes y después. |
| `visual/` | Pruebas visuales con Chrome y mock de Supabase (29 comprobaciones), y pruebas de lógica del cliente. |
| `shots/` | Capturas de la pestaña Lista, filtros y Mover. |

## Cambios en el cliente (`app.js`)
- Alta (`POST /levels`): una sola llamada `rpc/create_level_at`. Después `rpc/announce_level`. Antes eran dos llamadas (insert + reordenado).
- Movimiento (`PUT levels/move`): una sola llamada `rpc/move_level_at`, que devuelve `from`/`to` en la numeración unificada. El aviso `rpc/announce_move` usa ese `from` (antes era el puesto dentro de la lista).
- AUTO_AR y AREDL: sin cambios (sin diferencias en sus líneas).
- Puntos: con los datos actuales no cambian (la lista principal solo contiene Extreme e Insane). Pero el cálculo ahora sale de `score_pos`, así que un nivel principal de Easy/Medium/Hard da 0 puntos, como ya se decidió para la Fase 1. El formulario de Lista sigue permitiendo esas dificultades: **decisión pendiente** (ver PR).
- Lunas: sin cambios.
- Formulario de Lista +: la posición ahora es la **unificada** (108–113), no la de la lista. Antes era 1–6. Un valor como 3 se fija al inicio de la Lista + sin aviso.

## Revisión final: correcciones aplicadas
- `NULL` en `p_difficulty` con `p_plus` verdadero: antes se insertaba un nivel sin dificultad en la Lista + (confirmado). Ahora se rechaza. `p_plus` nulo: se rechaza explícitamente.
- Posición `0` o vacía: al final de su lista. Negativa: al inicio de su lista (igual que el cliente anterior).
- Bloqueo: `lock table levels in share row exclusive mode` (antes `for update`, que no frenaba inserciones de otros clientes).
- `search_path = ''` con todos los nombres calificados.
- Verificado con dos sesiones reales (`tests-concurrency.sh`): la segunda alta espera al bloqueo y entra al confirmar la primera.
- Producción: `fase2-apply-prod.sql` y `fase2-rollback-prod.sql` ejecutan todo en una sola transacción.

## Permisos y validaciones (verificado en local)
- Ambas funciones y los avisos comprueban `is_admin()` antes de hacer nada. Con un usuario no admin: rechazo y sin cambios en datos (4/4 en las comprobaciones).
- `anon` no tiene permiso de ejecución en `create_level_at` ni `move_level_at`; `authenticated` sí.
- La tabla de respaldo `fase2_function_backup` tiene RLS activado y sin permisos para `anon`, `authenticated` ni `service_role`.
- Validaciones: nombre obligatorio; Lista + solo Easy/Medium/Hard; dificultad de la Lista entre Easy y Extreme; nivel inexistente. Todas se rechazan sin dejar datos parciales.
- Las funciones son `SECURITY DEFINER` con `search_path = public`. Como bypasan RLS, la comprobación de `is_admin()` es la única barrera: por eso se prueba explícitamente.

## Atomicidad
- `create_level_at` bloquea la tabla (`for update`), inserta, reordena y devuelve el id. Si algo falla, PostgreSQL revierte todo.
- `move_level_at` hace lo mismo para el movimiento.
- Probado: fallo después del insert → no queda nivel ni reordenado parcial; fallo a mitad del reordenado → el estado queda idéntico al anterior.
- Demostrado en la base de ensayo (copia desechable) que el flujo anterior sí dejaba un nivel a medias.
- Limitación: `set_level_order` sigue existiendo sin bloqueo, por si algún cliente antiguo lo llama. El cliente nuevo no lo usa.

## Avisos con numeración unificada
- `announce_level` y `announce_move` calculan el puesto con el conteo de toda la lista (`count(*) where (pos,id) <= …`), en lugar del conteo dentro de cada lista.
- Verificado: los 113 niveles anuncian el mismo puesto que la web (Lista +: #108–#113). Un movimiento de la Lista + #110 → #108 anuncia "del #110 al #108".
- Las sustituciones se aplican sobre la definición real de producción y **se detienen si el número de coincidencias no es el esperado** (patrones A, B y C). Si producción difiere de lo esperado, la transacción falla sin cambiar nada.

## Aviso urgente (existe antes de esta PR)
El cliente que está en `main` sigue insertando niveles principales con `pos: group.length + 1`. Tras la Fase 1, eso da `pos` 108, que ya ocupa la primera Lista +. Un alta de un administrador con el cliente actual crea posiciones duplicadas. Esta PR lo corrige, pero **hasta que se despliegue, cualquier alta principal con el cliente actual duplica posiciones**.

## Orden de despliegue (requiere aprobación)
1. Confirmar copia de seguridad reciente de `levels` (la de la Fase 1 sigue siendo válida si no hubo altas desde entonces).
2. En el SQL editor de Supabase, **una sola transacción**: `begin;` + contenido de `fase2-apply.sql` + `commit;`.
3. Desplegar el cliente (`app.js`) **inmediatamente después**, en la misma ventana. Si el cliente antiguo convive con los avisos nuevos, los movimientos de la Lista + anunciarían puestos incoherentes hasta que se despliegue el cliente.
4. Comprobación manual por un administrador: un movimiento de prueba y revisar el aviso de Discord.

## Rollback (requiere aprobación)
1. Revertir el commit en `main` (o redesplegar la versión anterior de `app.js`).
2. En Supabase, en una transacción: `begin;` + `fase2-rollback.sql` + `commit;`. Restaura los avisos desde el respaldo y verifica que coinciden. La tabla de respaldo se conserva.

## Qué no se ha podido probar
- **Discord real:** no hay webhook ni bot en el entorno. Los avisos se capturan con una función de prueba que sustituye a `_discord_send`.
- **Producción:** no se ha ejecutado ninguna escritura. Las definiciones de producción se leyeron en modo solo lectura; las sustituciones no se han probado sobre la definición exacta de producción (sí sobre una réplica con los mismos patrones).
- **PostgREST real:** el cliente llama a las funciones con nombres de parámetro `p_*`. El mapeo JSON → argumentos se ha comprobado solo con el mock, no con PostgREST real.
- **Inicio de sesión real con Discord y RLS real** (se usa un mock).
- **Concurrencia real** con dos administradores a la vez.
- **Navegadores distintos de Chrome.**

## Revisión final (decisiones 1–3)

**1. Easy, Medium y Hard en la lista principal.** Permitidos. Dan 0 puntos y lunas según su dificultad (`MOONS`). El cliente (`board()` y `GET levels`) ya coincide con `_player_standing` de producción, que calcula lunas por dificultad para todos los récords y puntos solo para Extreme e Insane con `score_pos`. Las tarjetas y listas admin muestran las lunas cuando la dificultad las da. Con los datos actuales no cambia ningún total, porque la lista principal solo contiene Extreme e Insane.

**2. Formulario de Lista +.** La posición es la unificada. El rótulo del campo se calcula con el número real de niveles (`1–N`), sin valores fijos como 108–113. El servidor sigue aplicando el mismo criterio: vacío o 0 = final, negativo = inicio de la Lista +.

**3. Compactación de `pos`.** No se compactan los huecos. Sin cambios.

### Coherencia puntos / lunas / `score_pos`
- `score_pos` coincide con el rango E/I por `pos` en los 107 niveles principales (prueba `test_fase2.js`, snapshot).
- Pruebas lógicas: puntos, lunas, niveles y progreso idénticos por jugador (64 jugadores). 15/15.
- Lunas de Easy/Medium/Hard en la lista principal: solo se verifican contra la lógica de `_player_standing` leída en producción (solo lectura). No hay niveles de esas dificultades en la lista principal para probarlo con datos reales.

### Avisos de Discord
- `announce_level`: los puntos se muestran solo para Extreme e Insane (patrón D, `elsif n <= 150 then`). `announce_move`: igual (patrón E, `if not l.plus then`). Ambos patrones existen una sola vez en producción (comprobado en solo lectura).
- Limitación conocida: el número de puntos en el aviso sigue usando el contador unificado `n`. Coincide con el rango de puntos solo si todos los niveles por encima son Extreme o Insane. Queda como decisión abierta.

### Permisos (solo lectura en producción)
- `announce_level` y `announce_move`: sin EXECUTE para `anon` ni `PUBLIC`.
- `set_level_order(bigint[])`: **EXECUTE para PUBLIC** (y por tanto para `anon`). Está protegida por `is_admin()` dentro de la función, así que no es una fuga de datos, pero conviene revocarla. El cliente ya no la usa. **No está incluida en esta fase**: propongo revocarla en una fase aparte, previa aprobación.
- Las RPC nuevas (`create_level_at`, `move_level_at`) tienen revocado `PUBLIC` y `anon`.

### Validación PostgREST (`p_*`)
- No es posible validar contra un PostgREST real: no hay binario ni Docker activo en este entorno (el demonio de Docker no responde).
- Mitigación: el mapeo JSON → argumentos (nombres exactos, sensibles a mayúsculas) ya lo usa la app en producción con `rpc/announce_level` (`p_id`). Las RPC nuevas siguen la misma convención. Verificación recomendada antes del despliegue: una llamada de prueba a `rpc/create_level_at` y `rpc/move_level_at` en un entorno de staging, si se habilita uno.

### Suites tras los cambios
- `test_fase2.js`: 15/15
- `visual_test.py`: 29/29
- `tests-apply.sql`: 8/8 (réplicas de los `announce_*` ahora incluyen los fragmentos de puntos)
- `tests-local.sql`: 13/13
- `tests-hardening.sql`: 3/3
- `tests-concurrency.sh`: sin cambios desde la última ejecución
