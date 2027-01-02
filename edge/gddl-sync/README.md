# gddl-sync (Edge Function) — BORRADOR, NO DESPLEGADA

Sincronización manual de datos de GDDL v4 para los niveles Easy, Medium, Hard e Insane Demon.

## Archivos
- `lib.ts`: lógica pura (parser v4, tags, autoposición, score_pos, puntos, plan). Sin E/S. Fuente única.
- `sync.ts`: orquestación de la vista previa con dependencias inyectables. Solo peticiones GET a GDDL.
- `index.ts`: handler HTTP. Autorización por `is_admin` con el JWT del usuario. Arranque en Supabase al final.
- `deno-shim.d.ts`: declaraciones para comprobar tipos fuera de Deno.
- `test/`: pruebas. Node: `node --test test/*.test.ts`. Deno: `deno test --allow-all test/`.
- `INTEGRATION.md` e `integration.sh`: pruebas de integración contra staging (se niegan a ejecutarse contra producción).

## Acciones
- `{"action":"preview"}`: consulta GDDL y guarda una vista previa en `gddl_sync_runs`. No cambia niveles.
- `{"action":"apply","run_id":n,"confirm":true}`: llama a la RPC `gddl_apply_run` con el JWT del administrador.

## Secretos (Supabase, nunca en el frontend)
- `GDDL_KEY`: clave de la API de GDDL. Debe definirse como secreto de la función. Nunca se devuelve.
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`: los provee Supabase.

## Límites y fallos
- 700 ms entre peticiones (≈85/min, por debajo de 100/min). 429: reintento con `Retry-After`, máximo 3 veces.
- Un fallo de red, 429 agotado o respuesta no válida aborta toda la vista previa: no se guarda nada.
- 404, gd_id no numérico, rating ausente, tags incompletos o tag fuera del catálogo: el nivel se omite con motivo.
- Presupuesto de 120 s por vista previa.

## Pendiente
- `band_mismatch`: sin rangos verificados; no se calcula.
- Descripciones y `ordering` del catálogo: pendientes de los valores reales.
- Validado con Deno 2.9 (`deno check` y `deno test`). Pendiente: ejecución en el runtime de Supabase de staging (ver INTEGRATION.md).
- Despliegue, secreto `GDDL_KEY` y migración en producción: requieren autorización de Subzax.

## Lunas y datos públicos
- Las lunas se leen de `levels.moon_value` (valor fijo). La sincronización nunca lo escribe; ver `docs/lunas/README.md`.
- La vista previa muestra el impacto con valores fijos: reordenar niveles no cambia lunas.
- La web muestra de solo lectura el rating, tier, nombre, descripción y los dos tags representativos de GDDL (`level_gddl_tags`, `rep_rank` 1 y 2). Si esas tablas no existen en un entorno, la lista funciona sin esa tarjeta.
- Pruebas: `node --test test/*.test.ts` y `python3 -m deno test --allow-all test/` (43/43 cada una en la última regresión).
