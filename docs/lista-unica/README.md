# Lista única (eliminación de Lista +)

Estado: **preparada en la rama `lista-unica-frontend`; sin aplicar en producción ni desplegada.**

## Cambios

- `app.js`: una sola lista. Se eliminan la sección, la ruta y el selector de Lista +, la pestaña de récords de Lista +, la casilla de Lista + en «Sugerir» y el formulario de jugadores de Lista +. `#/plus` redirige a `#/`. Los niveles Easy, Medium y Hard Demon siguen dando lunas; su cálculo no cambia (`MOONS`). La ordenación usa solo `pos`.
- `app.js` (AUTO_AR): `aredlPlan` ignora los niveles Easy, Medium y Hard Demon; `PUT levels/aredl` solo escribe Extreme Demon e Insane Demon.
- `docs/security/edge/discord-bot/index.ts`: `/enviar record` sirve para toda la lista. `record-plus` queda como alias de compatibilidad hasta que se vuelvan a registrar los comandos. Se quita `record-plus` del registro.
- `docs/lista-unica/unify-single-list.sql`: migración de base de datos (sin cambios en esta rama).

## Pruebas

| Prueba | Qué cubre | Resultado |
|---|---|---|
| `test_lista_unica.js` (Node) | Puntos, lunas, niveles y progreso por jugador frente a `main`; posiciones; totales frente al baseline de producción; AUTO_AR con protección | 6/6 |
| `test_ui.py` (Playwright + Chrome) | Rutas, redirección de `#/plus`, nivel con lunas, envío de récord sin `plus`, sugerencia a la lista, panel admin (mover, alta sin `p_plus`), sin errores de página | 22/22 |
| `run-single-list.sh` (PostgreSQL staging) | Migración sobre copia de producción: carga fiel, puntos, lunas, posiciones y récords idénticos; T1–T5 | OK |

Antiguas, superadas por este cambio:
- `docs/fase2/visual/test_fase2.js` y `visual_test.py`: comprueban la numeración y los formularios de dos listas. Fallan por diseño.
- `docs/fase2/tests-local.sql`, `tests-hardening.sql`: dan por válidas altas con `p_plus = true`, que la migración rechaza.

## Orden de despliegue

El frontend nuevo funciona antes y después de la migración: ignora `plus` y `create_level_at` acepta `p_plus = false`. Antes de migrar, el movimiento de niveles de la Lista + queda limitado a su antiguo tramo (comportamiento heredado hasta la migración).

1. Revisar el PR y aprobarlo.
2. Aplicar `unify-single-list.sql` en producción, recalcular el baseline antes y comparar después.
3. Publicar el frontend (GitHub Pages desde `main`).
4. Desplegar la Edge Function `discord-bot` y registrar de nuevo los comandos desde el panel.

## Acciones de Subzax

- Autorizar el PR, la migración en producción y el despliegue.
- Desplegar la Edge Function actualizada (sin `record-plus` en el registro).
- Pulsar «Registrar comandos del bot» en el panel de admin.
- Comprobar en la web un alta y un movimiento, y el aviso en Discord.

## Curva de lunas (Easy, Medium y Hard Demon)

**Actualización:** las lunas ya no dependen de la posición. Cada nivel Easy, Medium y Hard Demon tiene un valor fijo en `levels.moon_value`, asignado al ingresar a la lista con la curva vigente (`round(1 + 64 · ((n−k)/(n−1))^1.5)`, de 65 a 1). Mover niveles o sincronizar GDDL no lo cambia. Ver `docs/lunas/`.

Historia: la curva original por posición está en `docs/lista-unica/moon-curve.sql`. Extreme e Insane no dan lunas; los puntos no cambian.

Valores actuales: Forsaken Neon 65 · Sakupen Egg 50 · Death Moon 36 · X 24 · Good Vibes 13 · Speed Racer 5 · The Lightning Road 1. Total de lunas de la comunidad: 362 (antes 29).
