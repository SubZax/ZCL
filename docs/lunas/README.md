# Lunas congeladas (moon_value)

Las lunas de cada nivel Easy, Medium y Hard Demon quedan fijas. Antes dependían de la posición del nivel en la lista, así que mover un nivel o sincronizar GDDL cambiaba las recompensas ya ganadas. Ahora cada nivel guarda su valor en `levels.moon_value`.

## Reglas aprobadas

1. Al ingresar a Easy, Medium o Hard Demon, el nivel recibe el valor de la curva vigente en ese momento (65 para el más alto, 1 para el más bajo, con `round(1 + 64 · ((n−k)/(n−1))^1.5)`). Ese valor queda fijo.
2. Insertar o mover otros niveles no cambia el valor de ningún nivel existente.
3. Los valores son definitivos. Solo una corrección administrativa puede cambiarlos (`admin_set_moon_value`), con motivo obligatorio, y queda registrada en `moon_value_audit`. No hay botón para recalcular todo.
4. Texto de reglas (comentario de `app.js` y documentación; no se ha añadido a la página pública de reglas):

> Cada nivel de las categorías Easy Demon, Medium Demon y Hard Demon tiene un valor fijo de lunas asignado al ingresar a la lista. Este valor no cambia cuando el nivel cambia de posición.

### Interpretaciones que conviene confirmar

- **Salir y volver a entrar en E/M/H.** Si un nivel sale de E/M/H, su valor se conserva (los lectores solo cuentan niveles E/M/H, así que en otra dificultad da 0 lunas). Si vuelve a entrar, recupera ese valor; no se recalcula. Así se respeta "valores definitivos".
- **Autorización de la corrección.** La tabla `admins` no tiene rol de propietario; la corrección exige ser administrador (`is_admin()`).
- **Página pública de reglas.** La lista de reglas de la web no tiene apartado de lunas, así que no se ha añadido el texto allí.

## Qué se ha cambiado

| Archivo | Cambio |
|---|---|
| `docs/lunas/migration_moon_value.sql` | Columna, copia inicial, auditoría, asignación al ingresar, lector `_level_moons` sobre el valor fijo, `create_level_at`, corrección administrativa y permisos |
| `docs/lunas/run-moon-value.sh` | Regresión completa desde el snapshot: carga fiel, unify, curva, GDDL, migración y pruebas |
| `docs/lunas/reference.sql` | Referencia de recompensas y md5 de `records` y `levels` (solo lectura) |
| `docs/lunas/test_moon_value_staging.sql` | 8 pruebas de comportamiento, en transacción con ROLLBACK |
| `app.js` | `moonMap` lee `moon_value` en lugar de la posición |
| `edge/gddl-sync/lib.ts`, `sync.ts`, `index.ts` | La vista previa usa valores congelados; `moonCurveByPosition` queda solo como espejo de la asignación |
| `edge/gddl-sync/test/*` | Pruebas actualizadas: lunas fijas y reordenar sin efecto en lunas |
| `docs/gddl/test_gddl_staging.sql` | Comprueba que `gddl_apply_run` no cambia `moon_value` |
| `docs/lista-unica/test_lista_unica.js`, `ui_mock.py` | Datos de prueba con `moon_value` como la migración |
| `docs/lista-unica/README.md` | Descripción actualizada |

## Procedimiento (solo staging)

`run-moon-value.sh` reconstruye `zcl_lu` desde el snapshot y ejecuta, en orden:

1. Carga del snapshot y comparación con la línea base de producción.
2. `unify-single-list.sql` y `moon-curve.sql`. La definición de `_level_moons` y de `_player_standing` coincide con producción (md5 idénticos).
3. `migration_gddl_v4.sql`.
4. Referencia antes y después de `migration_moon_value.sql`, con comparación exacta.
5. Pruebas de comportamiento, lista única, GDDL y permisos.

## Resultados (staging)

- Migración: puntos (20 345,60), lunas por jugador (65 jugadores) y md5 de `records` y de los campos de `levels` idénticos antes y después.
- Total de lunas: 194 = suma de un valor por nivel E/M/H. Las lunas por jugador suman 362 (suma por récords al 100 %). Las dos cifras son coherentes; la primera es la referencia de la migración.
- Pruebas de comportamiento: T1–T8 OK (migración, mover, alta en medio, cambio de dificultad, reordenar, permisos de escritura, corrección auditada, aislamiento).
- Regresión de lista única (SQL): T1–T5 PASS. Lógica (`test_lista_unica.js`): 6/6.
- GDDL SQL (staging, permisos, caducidad y concurrencia): OK. `gddl_apply_run` no cambia `moon_value`.
- Interfaz: `test_ui.py` 22/22, `test_gddl_ui.py` 13/13.
- Edge: Node 39/39, Deno `check` y `test` 39/39.

## Divergencias conocidas del staging

- Las funciones `announce_level` y `announce_move` de staging tienen texto distinto al de producción. Sus llamadas a lunas son las mismas (`_level_moons`).
- `announce_completion` no existe en staging. Solo usa lunas cuando el nivel es Lista +, que ya no existe.

## Pendiente (sin producción)

- Aplicar la migración en producción: requiere autorización expresa. Antes habrá que comprobar los md5 de las funciones de producción (`_level_moons`, `_player_standing`, `create_level_at`) frente a los de staging.
- Interfaz para la corrección administrativa (por ahora solo existe la función).
- `edge/gddl-sync/tools/moon_report.ts` modela la curva por posición del informe de decisión; se conserva como registro histórico.
