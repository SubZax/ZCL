# Lunas congeladas y correcciones autorizadas (moon_value)

Las lunas de cada nivel Easy, Medium y Hard Demon son fijas. Cada nivel guarda su valor en `levels.moon_value` al entrar en una de esas dificultades. Mover niveles, insertar otros niveles o sincronizar GDDL no cambia ese valor. Solo una corrección individual, pedida por un administrador y aprobada por otro, puede cambiarlo, y queda auditada.

## Reglas

1. Al ingresar a Easy, Medium o Hard Demon, el nivel recibe el valor de la curva vigente en ese momento (65 para el más alto, 1 para el más bajo). Ese valor se guarda en `moon_value`.
2. Mover un nivel dentro de la lista no cambia sus lunas. Insertar un nivel en medio no cambia el valor de ningún otro.
3. Si un nivel sale de E/M/H, su valor histórico se conserva y no cuenta como lunas mientras esté fuera. Si vuelve a entrar, recupera ese valor; no se recalcula.
4. GDDL nunca escribe `moon_value`. Hay un test que lo comprueba.
5. No hay recálculo global ni botón para recalcularlo todo.
6. Una corrección exige: solicitante con `moon_request`, aprobador distinto con `moon_approve`, motivo de al menos 10 caracteres, valor entre 1 y 65, distinto del actual, y sin otra corrección pendiente en el mismo nivel. Si el valor cambió desde la solicitud, la aprobación se rechaza.
7. La auditoría (`moon_value_audit`) guarda valor anterior, valor nuevo, motivo, quién solicitó, quién aprobó (`actor`), cuándo y el id de la corrección. Solo los administradores la leen.

Texto público (sección "Lunas de Easy, Medium y Hard Demon" en Reglamento):

> Cada nivel de las categorías Easy Demon, Medium Demon y Hard Demon tiene un valor fijo de lunas asignado al ingresar a la lista. Este valor no cambia cuando el nivel cambia de posición.

## Permisos

| Capacidad | Qué permite | Cómo se concede |
|---|---|---|
| administrador (`admins`) | Acceder al panel y ver el historial | Ya existente |
| `moon_request` | Solicitar una corrección | SQL, por el propietario de la base (ver abajo) |
| `moon_approve` | Aprobar o rechazar correcciones de otros | SQL, por el propietario de la base |

No existe RPC para conceder capacidades. Las tablas `admin_capabilities` y `moon_corrections` solo admiten lectura para administradores; las escrituras directas están revocadas.

Conceder capacidades en staging (como propietario de la base, sin secretos en el repositorio):

```sql
insert into public.admin_capabilities (user_id, capability)
values ('<uuid-del-administrador>', 'moon_request'), ('<uuid-del-aprobador>', 'moon_approve')
on conflict do nothing;
```

## Archivos

| Archivo | Contenido |
|---|---|
| `migration_moon_value.sql` | Columna `moon_value`, copia inicial, guardia de escritura, auditoría, asignación al ingresar, `_level_moons` sobre el valor fijo, `create_level_at`, eliminación de la antigua corrección libre `admin_set_moon_value` |
| `migration_moon_corrections.sql` | Capacidades, solicitudes (`moon_corrections`), RPC `admin_request_moon_correction`, `admin_decide_moon_correction`, `admin_cancel_moon_correction`, auditoría enlazada |
| `migration_security_hardening.sql` | Revoca EXECUTE a `public`, `anon` y `authenticated` en funciones internas y de trigger |
| `reference.sql` | Consultas de solo lectura: totales, puntos, md5 de `records` y `levels` |
| `test_moon_value_staging.sql` | T1–T8: migración, mover, alta, cambio de dificultad, reordenar, escritura directa denegada, sin cambios involuntarios |
| `test_moon_corrections_staging.sql` | C1–C14: permisos, validación, solicitud única, autoaprobación bloqueada, aprobación, rechazo, cancelación, valor obsoleto, historial |
| `test_moon_readers_staging.sql` | T-R1–T-R5: ninguna función de lunas usa la tabla fija; ninguna función GDDL referencia `moon_value` |
| `test_security_staging.sql` | S1–S5: privilegios de RPC, `search_path` en SECURITY DEFINER, RLS, lectura anónima |
| `test_moon_concurrency.sh` | K1–K3 en una copia desechable (`zcl_conc`): solicitudes simultáneas, aprobación única, espera por bloqueo |
| `run-moon-value.sh` | Reconstruye `zcl_lu` desde cero y ejecuta todo lo anterior |

## Orden de migraciones

Aplicar en este orden (las migraciones ya ejecutadas en producción no se repiten allí):

1. `docs/lista-unica/unify-single-list.sql` (según la documentación de lista única, ya aplicado en producción)
2. `docs/lista-unica/moon-curve.sql` (`_level_moons` con la curva original; su definición coincide con producción por md5, pero no se ha verificado que esté aplicado allí como migración)
3. `docs/gddl/migration_gddl_v4.sql` (tiene su propia transacción; no envolver con `-1`)
4. `docs/lunas/migration_moon_value.sql` (transacción única)
5. `docs/lunas/migration_moon_corrections.sql` (transacción única)
6. `docs/lunas/migration_security_hardening.sql` (transacción única)

`run-moon-value.sh` aplica exactamente esta secuencia sobre una base creada desde `zcl_stg`.

## Configuración y ejecución en staging

Requisitos: PostgreSQL 16 local, `psql`, `python3`, Node 22, Deno 2.x, Chrome para las pruebas de interfaz. Ninguno de los valores siguientes se guarda en el repositorio.

```bash
export PGHOST=/tmp/pgfase0 PGPORT=55432 PGUSER=postgres   # staging local; nunca producción
bash docs/lunas/run-moon-value.sh \
  <ruta-al-snapshot-pre-unify.json> \
  <ruta-a-la-linea-base.json> \
  <ruta-a-prod-triggers-defs.json>
```

Los tres archivos de entrada (snapshot, línea base y definiciones de triggers) contienen datos de la comunidad y viven fuera del repositorio. El script solo acepta el staging local (`PGHOST` = `/tmp/pgfase0` o `localhost`, y `PGPORT` = 55432) y rechaza cualquier otro destino antes de tocar nada. Escribe únicamente en `zcl_lu` y en la copia desechable `zcl_conc`.

Pruebas de interfaz (servidor estático en el puerto 8765 desde la raíz del repositorio):

```bash
python3 -m http.server 8765 &
python3 docs/lista-unica/test_ui.py        # esperado: 36/36
python3 docs/lista-unica/test_gddl_ui.py   # esperado: 13/13
```

Pruebas Edge (desde `edge/gddl-sync`):

```bash
node --test test/*.test.ts                 # 43/43
python3 -m deno check index.ts tools/moon_report.ts
python3 -m deno test --allow-all test/     # 43/43
python3 -m deno run --allow-read tools/moon_report.ts levels.json completions.json
```

## Resultados de la última regresión completa (staging, desde cero)

- Carga del snapshot fiel a la línea base de producción: OK.
- Migración de `moon_value`: puntos, lunas por jugador, récords y md5 de `levels` idénticos antes y después.
- `test_moon_value_staging.sql`: T1–T8 OK.
- `test_moon_corrections_staging.sql`: C1–C14 OK.
- `test_moon_readers_staging.sql`: T-R1–T-R5 OK.
- `test_security_staging.sql`: S1–S5 OK. S6 emite una advertencia (ver divergencias).
- `test_moon_concurrency.sh`: K1, K2 y K3 PASS.
- `test_gddl_expiry_concurrency.sh`: caducidad, concurrencia y bloqueo PASS.
- `test_gddl_staging.sql` y `test_gddl_permissions.sql`: OK.
- Lista única (SQL): T1–T5 PASS.
- Diferencia de funciones públicas antes y después de las migraciones de lunas: 25 → 34. Cambiadas: `create_level_at` y `_level_moons`. Nuevas: 9 (capacidades, solicitudes, auditoría, guardias y asignación). Ninguna otra función cambió.
- Interfaz: `test_ui.py` 36/36; `test_gddl_ui.py` 13/13.
- Edge: Node 43/43; Deno `check` exit 0; Deno `test` 43/43; `moon_report.ts` invariantes I1–I3 exit 0.

## Divergencias y pendientes

- **Tabla `admins` legible públicamente.** Existe una política `admins públicos` con `SELECT true`; las dumps de producción muestran lo mismo. No se ha cambiado porque la web carga `admins` para mostrar el propietario. Decisión pendiente del propietario.
- **Columna `is_owner`.** La web consulta `admins?select=is_owner`, pero la tabla de staging solo tiene `user_id`. Producción sí la tiene; hay que confirmarlo antes de desplegar.
- **Textos de `announce_level` y `announce_move`** de staging difieren de producción (solo en texto; las llamadas a lunas coinciden). `announce_completion` no existe en staging.
- **Catálogo GDDL.** Las descripciones y el orden de los tags no están en los archivos entregados; la sincronización los lee de `/api/tags` en ejecución. Sin acceso a gdladder.com desde el entorno de desarrollo no se ha validado contra la API real.
- **Producción sin tocar.** No se han ejecutado migraciones, despliegues ni cambios de datos en producción.
