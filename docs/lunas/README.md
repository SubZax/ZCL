# Lunas congeladas y correcciones autorizadas (moon_value)

Las lunas de cada nivel Easy, Medium y Hard Demon son fijas. Cada nivel guarda su valor en `levels.moon_value` al entrar en una de esas dificultades. Mover niveles, insertar otros o sincronizar GDDL no cambia ese valor. Solo un **propietario** puede corregirlo, con una corrección individual, motivo obligatorio y auditoría, y la aprobación la debe dar **otro propietario**.

## Reglas

1. Al ingresar a Easy, Medium o Hard Demon, el nivel recibe el valor de la curva vigente en ese momento (65 para el más alto, 1 para el más bajo). Ese valor se guarda en `moon_value`.
2. Mover un nivel no cambia sus lunas. Insertar un nivel en medio no cambia el valor de ningún otro.
3. Si un nivel sale de E/M/H, su valor histórico se conserva y no cuenta como lunas mientras esté fuera. Si vuelve a entrar, recupera ese valor; no se recalcula.
4. GDDL nunca escribe `moon_value`. Hay pruebas que lo comprueban.
5. No hay recálculo global ni botón para recalcularlo todo.
6. Autorización según la columna real de producción `admins.is_owner`:
   - Solo un propietario (`is_owner = true`) puede solicitar, aprobar, rechazar o cancelar.
   - Quien solicita no puede aprobar su propia corrección: la aprueba o rechaza **otro propietario**.
   - Un administrador sin `is_owner` no ve ni puede usar las acciones.
7. Una corrección exige: motivo de al menos 10 caracteres, valor entre 1 y 65, distinto del actual, nivel E/M/H, y no tener otra corrección pendiente en el mismo nivel. Si el valor cambió desde la solicitud, la aprobación se rechaza y no se aplica nada.
8. La auditoría (`moon_value_audit`) guarda valor anterior, valor nuevo, motivo, quién solicitó, quién aprobó (`actor`), cuándo y el id de la corrección. Solo la leen los administradores (RLS).

Texto público (sección "Lunas de Easy, Medium y Hard Demon" en Reglamento):

> Cada nivel de las categorías Easy Demon, Medium Demon y Hard Demon tiene un valor fijo de lunas asignado al ingresar a la lista. Este valor no cambia cuando el nivel cambia de posición.

## Bloqueo operativo: hay un solo propietario

En producción hay **un único propietario** (`admins.is_owner`, 1 de 8 administradores). Con la regla de dos personas, ninguna corrección puede aprobarse hasta que exista un segundo propietario. No se ha relajado la regla sin decisión expresa. Opciones:

- Conceder `is_owner` a un segundo propietario (acción de administración, fuera del código).
- Permitir la autoaprobación del único propietario (cambio de diseño; requiere decisión explícita).

Consecuencia para la cancelación: la RPC `admin_cancel_moon_correction` exige `is_owner()` **y** ser quien la solicitó. Si el solicitante pierde `is_owner`, no puede cancelar su corrección pendiente; solo otro propietario puede rechazarla.

## Archivos

| Archivo | Contenido |
|---|---|
| `staging_align_admins.sql` | **Solo staging.** Añade `admins.is_owner` para reproducir el esquema real de producción (la columna ya existe en producción; no es migración de producción) |
| `migration_moon_value.sql` | Columna `moon_value`, copia inicial, guardia de escritura, auditoría, asignación al ingresar, `_level_moons` sobre el valor fijo, `create_level_at`, eliminación de la antigua corrección libre `admin_set_moon_value` |
| `migration_moon_corrections.sql` | `is_owner()`, tabla `moon_corrections`, RPC `admin_request_moon_correction`, `admin_decide_moon_correction`, `admin_cancel_moon_correction`, auditoría enlazada |
| `migration_security_hardening.sql` | Revoca EXECUTE a `public`, `anon` y `authenticated` en funciones internas y de trigger |
| `migration_admins_lectura.sql` | Sustituye la política pública `admins públicos` (SELECT true) por lectura solo para autenticados |
| `reference.sql` | Consultas de solo lectura: totales, puntos, md5 de `records` y `levels` |
| `test_moon_value_staging.sql` | T1–T8: migración, mover, alta, cambio de dificultad, reordenar, escritura directa denegada, sin cambios involuntarios |
| `test_moon_corrections_staging.sql` | C1–C14: propiedad, validación, solicitud única, autoaprobación bloqueada, aprobación, rechazo, cancelación, valor obsoleto, historial |
| `test_moon_readers_staging.sql` | T-R1–T-R5: ninguna función de lunas usa la tabla fija; ninguna función GDDL referencia `moon_value` |
| `test_security_staging.sql` | S1–S6: privilegios de RPC, `search_path` en SECURITY DEFINER, RLS, lectura anónima de `admins` y correcciones |
| `test_moon_concurrency.sh` | K1–K3 en una copia desechable (`zcl_conc`): solicitudes simultáneas, aprobación única, espera por bloqueo |
| `run-moon-value.sh` | Reconstruye `zcl_lu` desde el snapshot y ejecuta todo lo anterior. Sin `|| true`: un fallo de prueba detiene la ejecución con código distinto de cero |

## Orden de migraciones

| # | Archivo | Entorno | Nota |
|---|---|---|---|
| 1 | `docs/lista-unica/unify-single-list.sql` | Aplicada en producción (`list_migrations`: `unify_single_list`) | Su único `update` de datos (`plus = false`) es no-op: no hay niveles `plus`. |
| 2 | `docs/lista-unica/moon-curve.sql` | Aplicada en producción (`list_migrations`: `moon_curve_easy_medium_hard`); la definición de `_level_moons` coincide por md5 | Solo define funciones. Ejecutar con `-1`. |
| 3 | `docs/gddl/migration_gddl_v4.sql` | Pendiente | Tiene su propia transacción; no envolver con `-1`. |
| 4 | `docs/lunas/migration_moon_value.sql` | Pendiente | Transacción única. **Ejecutar con `psql -1`**: usa `LOCK TABLE`, que exige transacción explícita (sin `-1` falla). |
| 5 | `docs/lunas/migration_moon_corrections.sql` | Pendiente | Transacción única. Requiere `admins.is_owner` (ya existe en producción). **Redefine `is_owner()`**: en producción tiene `search_path = 'public'` y EXECUTE para `anon`; aquí queda con `search_path = ''` y sin EXECUTE para `anon`. El cuerpo es el mismo y para `anon` (sin `auth.uid()`) devuelve false en ambos casos. |
| 6 | `docs/lunas/migration_security_hardening.sql` | Pendiente | Transacción única. |
| 7 | `docs/lunas/migration_admins_lectura.sql` | Pendiente | Transacción única. Ver consecuencia para visitantes anónimos abajo. |

**Nada de esto se ha aplicado en producción.** Las migraciones 3–7 y el despliegue de la Edge Function requieren autorización expresa.

Antes de aplicar en producción hay que confirmar, en solo lectura: los md5 de `_level_moons`, `_player_standing`, `create_level_at` y `is_admin()`; que `authenticated` no tiene UPDATE de tabla completa sobre `levels` una vez aplicada la migración 4; y que `admins` tiene RLS activo.

## Configuración y ejecución en staging

Requisitos: PostgreSQL 16 local, `psql`, `python3`, Node 22, Deno 2.x, Chrome para las pruebas de interfaz. Ningún valor sensible se guarda en el repositorio.

```bash
export PGHOST=/tmp/pgfase0 PGPORT=55432 PGUSER=postgres   # staging local
bash docs/lunas/run-moon-value.sh \
  <snapshot-de-produccion.json> \
  <linea-base-de-produccion.json> \
  <prod-triggers-defs.json>
```

El script solo acepta `PGHOST` = `/tmp/pgfase0` o `localhost` y `PGPORT` = 55432; rechaza cualquier otro destino antes de tocar nada. Escribe en `zcl_lu` y en la copia desechable `zcl_conc`.

**Snapshot.** Se obtiene con lecturas `SELECT` de producción (sin escrituras) y se guarda fuera del repositorio, en el formato de `load_snapshot.py` (claves `levels`, `records`, `submissions`, `level_suggestions`, `admins`, `counts`, `pos_range`, `taken_at`). La línea base (`baseline.sql`) se ejecuta también en solo lectura.

**Permisos de propietario en staging** (como propietario de la base, sin secretos):

```sql
insert into public.admins (user_id, is_owner)
values ('<uuid-propietario-1>', true), ('<uuid-propietario-2>', true)
on conflict (user_id) do update set is_owner = true;
```

Pruebas de interfaz (servidor estático en el puerto 8765, desde la raíz del repositorio):

```bash
python3 -m http.server 8765 &
python3 docs/lista-unica/test_ui.py        # 37/37
python3 docs/lista-unica/test_gddl_ui.py   # 13/13
```

Pruebas Edge (desde `edge/gddl-sync`):

```bash
node --test test/*.test.ts                                   # 56/56
python3 -m deno check index.ts tools/moon_report.ts
python3 -m deno test --allow-all test/                       # 56/56
python3 -m deno run --allow-read tools/moon_report.ts levels-current.json completions-current.json
```

## Resultados de la última reconstrucción completa (staging, desde el snapshot actual de producción)

- Carga del snapshot fiel a la línea base de producción actual (71 jugadores, 20 546,03 puntos, 41 lunas por la fórmula de línea base): OK.
- Migración de `moon_value`: puntos, lunas por jugador, récords y md5 de `levels` idénticos antes y después.
- `test_moon_value_staging.sql`: T1–T8 OK.
- `test_moon_corrections_staging.sql`: C1–C14 OK.
- `test_moon_readers_staging.sql`: T-R1–T-R5 OK.
- `test_security_staging.sql`: S1–S6 OK.
- `test_moon_concurrency.sh`: K1, K2 y K3 PASS.
- `test_gddl_expiry_concurrency.sh`: caducidad, concurrencia y bloqueo PASS.
- `test_gddl_staging.sql` y `test_gddl_permissions.sql`: 9 comprobaciones OK.
- Lista única (SQL): T1–T5 PASS.
- Funciones públicas antes y después de las migraciones de lunas: cambian `create_level_at` y `_level_moons`; se añaden las funciones de lunas y `is_owner`. Ninguna otra función cambia su definición.
- Informe de lunas sobre los datos actuales (120 niveles, 283 récords al 100 %): invariantes I1–I3 OK.

## Consecuencia para visitantes anónimos (`migration_admins_lectura.sql`)

- La política pública se sustituye por lectura para autenticados. Los visitantes sin sesión dejan de ver insignias de administrador. La web no falla: `anon` conserva el privilegio de tabla, y con RLS recibe cero filas. Quitar el privilegio sí rompería la carga pública.
- La comprobación de propietario de la web (líneas 125–126 de `app.js`) ya va autenticada.

## Divergencias y pendientes

- **GDDL sin validación en vivo.** El entorno no alcanza gdladder.com. Las pruebas usan fixtures: datos reales proporcionados (Death Moon y los tags de Acropolis) y casos sintéticos, marcados como tales en `test/matrix.test.ts`. El rating de Acropolis es FIXTURE no verificado. No hay ninguna sincronización real contra la API.
- **Catálogo GDDL.** Las descripciones y el orden de los tags no están en los datos entregados; se importarán al sincronizar.
- **Un solo propietario** (ver arriba).
- **`authenticated` con UPDATE de tabla completa sobre `levels` en producción.** La migración 4 revoca la escritura directa de `moon_value` y restringe columnas en staging; hay que verificarlo en producción antes de desplegar.
- **Textos de `announce_level` y `announce_move`.** Staging y producción difieren solo en texto. Se conservan los de producción; no se ha modificado ningún anuncio.
- **Producción sin tocar.** No se han ejecutado migraciones, despliegues ni cambios de datos en producción. Las lecturas se usaron solo para obtener el snapshot, la línea base y el estado de esquema.
