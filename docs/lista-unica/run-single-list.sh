#!/usr/bin/env bash
# Regresión de la lista única en STAGING LOCAL, con una copia de producción cargada.
# Uso: run-single-list.sh <snapshot.json> <baseline-produccion.json> <prod-triggers-defs.json>
# El snapshot y la línea base viven fuera del repositorio (contienen datos de la comunidad).
set -euo pipefail
export PGHOST=${PGHOST:-/tmp/pgfase0} PGPORT=${PGPORT:-55432} PGUSER=${PGUSER:-postgres}
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(dirname "$(dirname "$HERE")")"
SNAP="$1"; BASE_PROD="$2"; TRIG="$3"
DB=zcl_lu
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

compare() { # $1 = referencia, $2 = actual, $3 = nombre del paso
  python3 -I - "$1" "$2" "$3" <<'PY'
import json, sys
a = (lambda o: o.get('baseline', o))(json.load(open(sys.argv[1]))); b = (lambda o: o.get('baseline', o))(json.load(open(sys.argv[2])))
bad = [k for k in a if a[k] != b[k]]
print(f'{sys.argv[3]}:', 'OK' if not bad else 'DIFERENCIAS ' + ', '.join(bad))
raise SystemExit(1 if bad else 0)
PY
}

psql -d postgres -qc "drop database if exists $DB"
psql -d postgres -qc "create database $DB template zcl_stg"
python3 "$HERE/gen_staging_triggers.py" "$TRIG" > "$TMP/triggers.sql"
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$TMP/triggers.sql"
python3 "$HERE/load_snapshot.py" "$SNAP" > "$TMP/load.sql"
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$TMP/load.sql"

psql -d $DB -Atc "$(cat "$HERE/baseline.sql")" > "$TMP/stg-before.json"
compare "$BASE_PROD" "$TMP/stg-before.json" "carga de staging fiel a producción"

psql -d $DB -v ON_ERROR_STOP=1 -1 -q -f "$REPO/docs/lista-unica/unify-single-list.sql"
psql -d $DB -Atc "$(cat "$HERE/baseline.sql")" > "$TMP/stg-after.json"
compare "$TMP/stg-before.json" "$TMP/stg-after.json" "tras la migración: puntos, lunas, posiciones y récords idénticos"

psql -d $DB -v ON_ERROR_STOP=1 -q -f "$HERE/tests-single-list.sql" 2>&1 | grep -E "NOTICE:  (PASS|FIN)|FAIL|ERROR" | sed 's/^.*NOTICE:  //'
echo "== hecho"
