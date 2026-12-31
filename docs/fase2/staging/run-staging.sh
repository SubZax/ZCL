#!/usr/bin/env bash
# Reproduce la verificación de Fase 2 en STAGING LOCAL (PostgreSQL 16 + PostgREST 12.2.3). Nunca producción.
# Requiere: PostgreSQL local con la base zcl_test (réplica migrada), binario ./postgrest en /tmp/pgrst, psql y python3.
set -euo pipefail
export PGHOST=${PGHOST:-/tmp/pgfase0} PGPORT=${PGPORT:-55432} PGUSER=${PGUSER:-postgres}
HERE="$(cd "$(dirname "$0")" && pwd)"; FASE2="$(dirname "$HERE")"

psql -d postgres -qc "drop database if exists zcl_stg"
psql -d postgres -qc "create database zcl_stg template zcl_test"
for f in 00-setup.sql 10-prod-functions.sql 11-prod-acl.sql 12-prod-rls.sql 13-vault-stub.sql; do psql -d zcl_stg -v ON_ERROR_STOP=1 -q -f "$HERE/$f" >/dev/null; done
psql -d zcl_stg -v ON_ERROR_STOP=1 -1 -q -f "$FASE2/fase2-apply.sql"
psql -d zcl_stg -v ON_ERROR_STOP=1 -1 -q -f "$FASE2/../security/vault-discord-token.sql" >/dev/null
echo "== avisos y puntuación (SQL, como authenticated)"
psql -d zcl_stg -v ON_ERROR_STOP=1 -f "$HERE/tests-staging-announce.sql" 2>&1 | grep -E "NOTICE:  PASS|ERROR|FAIL"

echo "== token en Vault (staging, valores falsos)"
psql -d zcl_stg -v ON_ERROR_STOP=1 -f "$HERE/tests-vault-token.sql" 2>&1 | grep -E "NOTICE:  PASS|ERROR|FAIL"

echo "== PostgREST (HTTP)"
(cd /tmp/pgrst && ./postgrest "$HERE/stg.conf" >/tmp/pgrst/pgrst.log 2>&1 &)
sleep 3
python3 "$HERE/tests-postgrest.py" || true
pkill -f "postgrest $HERE/stg.conf" || true
echo "== rollback sobre copia"
psql -d postgres -qc "drop database if exists zcl_rb"; psql -d postgres -qc "create database zcl_rb template zcl_stg"
psql -d zcl_rb -v ON_ERROR_STOP=1 -1 -q -f "$FASE2/fase2-rollback.sql" && echo "ROLLBACK_OK"
psql -d postgres -qc "drop database zcl_rb"
