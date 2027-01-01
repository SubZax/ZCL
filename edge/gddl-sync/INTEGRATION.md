# Pruebas de integración — gddl-sync (STAGING)

Objetivo: verificar la Edge Function contra GDDL real y contra un Supabase de **staging**. Nunca producción.

## Requisitos
- Proyecto Supabase de staging, con la migración `docs/gddl/migration_gddl_v4.sql` aplicada y la Edge Function desplegada **en staging** (Subzax autoriza el despliegue).
- Secretos de la función en staging: `GDDL_KEY` (clave de la API de GDDL). Nunca en el frontend ni en el repositorio.
- Un usuario administrador de staging: su JWT en `STAGING_ADMIN_JWT`, y uno sin permisos en `STAGING_USER_JWT`.
- `GDDL_KEY_CHECK`: clave de GDDL solo para la consulta directa del paso 3 del script. Nunca se imprime ni se guarda; la función usa su propio secreto.
- Runtime: Deno 2.x (`deno --version`). Pruebas unitarias con `deno test --allow-all edge/gddl-sync/test/`.

## Ejecución
```
STAGING_SB_URL=https://<ref-staging>.supabase.co \
STAGING_ANON_KEY=<anon-staging> \
STAGING_ADMIN_JWT=<jwt-admin> STAGING_USER_JWT=<jwt-no-admin> \
bash edge/gddl-sync/integration.sh
```
El script **se niega** a ejecutarse si `STAGING_SB_URL` apunta al proyecto de producción (`iioqkbuujignkjkuuqbt`).

## Qué verifica (y resultado esperado)
1. **Autenticación:** sin JWT → 401; JWT sin permisos → 403; GET → 405.
2. **Secreto GDDL_KEY:** la función responde 500 `config` si falta (comprobado quitando el secreto solo en staging). La respuesta nunca contiene la clave.
3. **Consultas reales a GDDL:** `GET /api/levels/8660411` → 200 con `levelId`; `GET /api/levels/999999999` → 404. Se comprueba la forma de la respuesta, no los valores.
4. **Vista previa:** admin → 200 con `run_id` y `summary`; `summary.levels` contiene rating, tier, showcase, tags y posiciones; `summary.impact` contiene jugadores afectados.
5. **Aplicación:** `apply` sin `confirm: true` → 400; con `confirm: true` → 200 y `applied_levels`.
6. **Caducidad:** una vista previa de más de 30 minutos → 409 con «caducada» (comprobado en SQL: `test_gddl_expiry_concurrency.sh`).
7. **Concurrencia:** dos aplicaciones simultáneas de la misma vista previa → solo una aplica; un movimiento manual en curso hace esperar a la aplicación (comprobado en SQL).
8. **Cambios concurrentes:** si un nivel cambia de puesto tras la vista previa → 409 «La lista cambió desde la vista previa».
9. **Sin efectos secundarios:** durante la vista previa no hay escrituras en `records`, ni llamadas a `announce_*`, ni cambios de dificultad.

Cada paso imprime `PASS` o `FAIL`. Cualquier `FAIL` detiene la verificación.

## Lo que NO cubre
- Producción. Despliegue y migración en producción requieren autorización expresa de Subzax.
- Los valores concretos de rating: GDDL cambia; se verifica la estructura, no los números.
