#!/usr/bin/env bash
# Regresión completa de lunas congeladas en STAGING LOCAL (zcl_lu).
# Cadena: snapshot pre-unify -> unify -> moon-curve -> GDDL v4 -> moon_value -> pruebas.
# Uso: run-moon-value.sh <snapshot.json> <baseline-produccion.json> <prod-triggers-defs.json>
# El snapshot y la línea base viven fuera del repositorio (contienen datos de la comunidad).
set -euo pipefail
export PGHOST=${PGHOST:-/tmp/pgfase0} PGPORT=${PGPORT:-55432} PGUSER=${PGUSER:-postgres}
HERE="$(cd "$(dirname "$0")" && pwd)"; REPO="$(dirname "$(dirname "$HERE")")"
LISTA="$REPO/docs/lista-unica"; GDDL="$REPO/docs/gddl"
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
ref() { psql -d $DB -X -At -v ON_ERROR_STOP=1 -f "$HERE/reference.sql" > "$1"; }

psql -d postgres -qc "drop database if exists $DB"
psql -d postgres -qc "create database $DB template zcl_stg"
python3 "$LISTA/gen_staging_triggers.py" "$TRIG" > "$TMP/triggers.sql"
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$TMP/triggers.sql"
python3 "$LISTA/load_snapshot.py" "$SNAP" > "$TMP/load.sql"
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$TMP/load.sql"
psql -d $DB -Atc "$(cat "$LISTA/baseline.sql")" > "$TMP/stg-load.json"
compare "$BASE_PROD" "$TMP/stg-load.json" "carga de staging fiel a producción"

psql -d $DB -v ON_ERROR_STOP=1 -1 -q -f "$LISTA/unify-single-list.sql"
psql -d $DB -v ON_ERROR_STOP=1 -1 -q -f "$LISTA/moon-curve.sql"
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$GDDL/migration_gddl_v4.sql" >/dev/null
ref "$TMP/ref-curve.txt"
psql -d $DB -v ON_ERROR_STOP=1 -1 -q -f "$HERE/migration_moon_value.sql"
ref "$TMP/ref-frozen.txt"
if diff -q "$TMP/ref-curve.txt" "$TMP/ref-frozen.txt" >/dev/null; then
  echo "moon_value preserva puntos, lunas por jugador, total y récords: OK"
else
  echo "moon_value: DIFERENCIAS respecto a la curva previa"; diff "$TMP/ref-curve.txt" "$TMP/ref-frozen.txt" || true; exit 1
fi

psql -d $DB -v ON_ERROR_STOP=1 -q -f "$HERE/test_moon_value_staging.sql" 2>&1 | grep -E "NOTICE:  T|ERROR|FALLA" | sed 's/^.*NOTICE:  //'
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$LISTA/tests-single-list.sql" 2>&1 | grep -E "NOTICE:  (PASS|FIN)|FAIL|ERROR" | sed 's/^.*NOTICE:  //' || true
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$GDDL/test_gddl_staging.sql" 2>&1 | grep -E "OK|FAIL|FALLA|RESUMEN|ERROR" | sed 's/^.*NOTICE:  //' || true
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$GDDL/test_gddl_permissions.sql" 2>&1 | grep -E "OK|FAIL|FALLA|RESUMEN|ERROR" | sed 's/^.*NOTICE:  //' || true
echo "== hecho"
