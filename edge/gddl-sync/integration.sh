#!/usr/bin/env bash
# Pruebas de integración de gddl-sync contra STAGING. Ver INTEGRATION.md. Nunca producción.
set -uo pipefail
PROD_REF=iioqkbuujignkjkuuqbt
: "${STAGING_SB_URL:?Define STAGING_SB_URL}"; : "${STAGING_ANON_KEY:?Define STAGING_ANON_KEY}"
: "${STAGING_ADMIN_JWT:?Define STAGING_ADMIN_JWT}"; : "${STAGING_USER_JWT:?Define STAGING_USER_JWT}"
case "$STAGING_SB_URL" in *"$PROD_REF"*) echo "NEGADO: la URL apunta a producción."; exit 2;; esac
FN="$STAGING_SB_URL/functions/v1/gddl-sync"
FAILS=0
ok()   { echo "PASS $1"; }
bad()  { echo "FAIL $1"; FAILS=$((FAILS+1)); }
code() { curl -s -o /tmp/gi_body -w "%{http_code}" "$@"; }
post() { # $1 token, $2 json
  curl -s -o /tmp/gi_body -w "%{http_code}" -X POST "$FN" -H "apikey: $STAGING_ANON_KEY" -H "Authorization: Bearer $1" -H "Content-Type: application/json" -d "$2"; }

# 1. Autenticación
c=$(code -X POST "$FN" -H "apikey: $STAGING_ANON_KEY" -H "Content-Type: application/json" -d '{"action":"preview"}')
[ "$c" = 401 ] && ok "sin JWT → 401" || bad "sin JWT → $c"
c=$(post "$STAGING_USER_JWT" '{"action":"preview"}'); [ "$c" = 403 ] && ok "usuario sin permisos → 403" || bad "usuario sin permisos → $c"
c=$(code "$FN" -H "apikey: $STAGING_ANON_KEY" -H "Authorization: Bearer $STAGING_ADMIN_JWT"); [ "$c" = 405 ] && ok "GET → 405" || bad "GET → $c"

# 2. Secreto: la respuesta nunca muestra la clave
c=$(post "$STAGING_ADMIN_JWT" '{"action":"preview"}')
if grep -q "$STAGING_ADMIN_JWT" /tmp/gi_body 2>/dev/null; then bad "la respuesta expone credenciales"; else ok "respuesta sin credenciales"; fi
[ "$c" = 200 ] && ok "administrador → vista previa 200" || bad "administrador → $c: $(cat /tmp/gi_body)"
RUN=$(python3 -c "import json;print(json.load(open('/tmp/gi_body')).get('run_id',''))" 2>/dev/null)

# 3. Consultas reales a GDDL (estructura, no valores)
c=$(curl -s -o /tmp/gi_l -w "%{http_code}" "https://gdladder.com/api/levels/8660411" -H "Authorization: Bearer ${GDDL_KEY_CHECK:-}")
[ "$c" = 200 ] && python3 -c "import json,sys; d=json.load(open('/tmp/gi_l')); assert d['levelId']==8660411 and 'rating' in d and 'Meta' in d" 2>/dev/null && ok "GDDL /levels/8660411 → 200 con levelId, rating, Meta" || bad "GDDL /levels/8660411 → $c"
c=$(curl -s -o /dev/null -w "%{http_code}" "https://gdladder.com/api/levels/999999999" -H "Authorization: Bearer ${GDDL_KEY_CHECK:-}")
[ "$c" = 404 ] && ok "GDDL id inexistente → 404" || bad "GDDL id inexistente → $c"

# 4. Vista previa con contenido
python3 -c "import json;d=json.load(open('/tmp/gi_body'));s=d['summary'];assert all(k in s for k in ['levels','impact','flagged','pending'])" 2>/dev/null && ok "vista previa con levels, impact, flagged, pending" || bad "vista previa incompleta"

# 5. Aplicación sin confirmación y con confirmación
c=$(post "$STAGING_ADMIN_JWT" "{\"action\":\"apply\",\"run_id\":${RUN:-0}}"); [ "$c" = 400 ] && ok "apply sin confirm → 400" || bad "apply sin confirm → $c"
c=$(post "$STAGING_ADMIN_JWT" "{\"action\":\"apply\",\"run_id\":${RUN:-0},\"confirm\":true}"); [ "$c" = 200 ] && ok "apply confirmado → 200" || bad "apply confirmado → $c: $(cat /tmp/gi_body)"
c=$(post "$STAGING_ADMIN_JWT" "{\"action\":\"apply\",\"run_id\":${RUN:-0},\"confirm\":true}"); [ "$c" = 409 ] && ok "segunda aplicación de la misma vista previa → 409" || bad "segunda aplicación → $c"

# 6-8. Caducidad, concurrencia y cambios concurrentes: ver test_gddl_expiry_concurrency.sh y test_gddl_staging.sql (check_4)
echo "Caducidad y concurrencia: ejecutar docs/gddl/test_gddl_expiry_concurrency.sh contra staging."
echo "Resultado: $((FAILS)) fallos."
exit $FAILS
