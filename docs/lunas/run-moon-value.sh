#!/usr/bin/env bash
# Regresión completa de lunas congeladas en STAGING LOCAL (zcl_lu).
# Cadena: snapshot pre-unify -> unify -> moon-curve -> GDDL v4 -> moon_value -> pruebas.
# Uso: run-moon-value.sh <snapshot.json> <baseline-produccion.json> <prod-triggers-defs.json>
# El snapshot y la línea base viven fuera del repositorio (contienen datos de la comunidad).
set -euo pipefail
export PGHOST=${PGHOST:-/tmp/pgfase0} PGPORT=${PGPORT:-55432} PGUSER=${PGUSER:-postgres}
# Protección: solo staging local. Cualquier otro host se rechaza antes de tocar nada.
case "$PGHOST" in /tmp/pgfase0|localhost|127.0.0.1) ;; *) echo "Rechazado: PGHOST=$PGHOST no es el staging local"; exit 2;; esac
[ "$PGPORT" = 55432 ] || { echo "Rechazado: PGPORT=$PGPORT no es el staging local (55432)"; exit 2; }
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
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$HERE/staging_align_admins.sql"   # SOLO staging: columna is_owner de producción
python3 "$LISTA/load_snapshot.py" "$SNAP" > "$TMP/load.sql"
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$TMP/load.sql"
psql -d $DB -Atc "$(cat "$LISTA/baseline.sql")" > "$TMP/stg-load.json"
compare "$BASE_PROD" "$TMP/stg-load.json" "carga de staging fiel a producción"

psql -d $DB -v ON_ERROR_STOP=1 -1 -q -f "$LISTA/unify-single-list.sql"
psql -d $DB -v ON_ERROR_STOP=1 -1 -q -f "$LISTA/moon-curve.sql"
psql -d $DB -v ON_ERROR_STOP=1 -q -f "$GDDL/migration_gddl_v4.sql" >/dev/null
ref "$TMP/ref-curve.txt"
psql -d $DB -v ON_ERROR_STOP=1 -1 -q -f "$HERE/migration_moon_value.sql"
psql -d $DB -v ON_ERROR_STOP=1 -1 -q -f "$HERE/migration_moon_corrections.sql"
psql -d $DB -v ON_ERROR_STOP=1 -1 -q -f "$HERE/migration_security_hardening.sql"
psql -d $DB -v ON_ERROR_STOP=1 -1 -q -f "$HERE/migration_admins_lectura.sql"
ref "$TMP/ref-frozen.txt"
if diff -q "$TMP/ref-curve.txt" "$TMP/ref-frozen.txt" >/dev/null; then
  echo "moon_value preserva puntos, lunas por jugador, total y récords: OK"
else
  echo "moon_value: DIFERENCIAS respecto a la curva previa"; diff "$TMP/ref-curve.txt" "$TMP/ref-frozen.txt" || true; exit 1
fi

run_test() { # $1 = archivo SQL, $2 = patrón de líneas a mostrar, $3 = nombre
  local out="$TMP/$3.out"
  if ! psql -d $DB -X -v ON_ERROR_STOP=1 -q -f "$1" > "$out" 2>&1; then
    echo "FALLO en $3:"; grep -E "ERROR|FALLA|CONTEXT|DETAIL" "$out" | head -20; return 1
  fi
  { grep -E "$2" "$out" || true; } | sed 's/^.*NOTICE:  //'
}
run_test "$HERE/test_moon_value_staging.sql" "NOTICE:  T|FALLA" moon_value
run_test "$HERE/test_moon_corrections_staging.sql" "NOTICE:  C|FALLA" correcciones
run_test "$HERE/test_moon_readers_staging.sql" "NOTICE:  T-R|FALLA" lectores_lunas
run_test "$HERE/test_security_staging.sql" "NOTICE:  S|FALLA" seguridad
run_script() { # $1 = script bash, $2 = nombre; los scripts terminan con código distinto de 0 ante cualquier fallo
  local out="$TMP/$2.out"
  if ! bash "$1" > "$out" 2>&1; then
    echo "FALLO en $2:"; grep -E "FAIL|FALLA|ERROR|Solo" "$out" | head -20; return 1
  fi
  grep -E "PASS|FAIL|RESUMEN" "$out" || true
}
run_script "$HERE/test_moon_concurrency.sh" concurrencia_lunas
run_script "$GDDL/test_gddl_expiry_concurrency.sh" concurrencia_gddl
run_test "$LISTA/tests-single-list.sql" "NOTICE:  (PASS|FIN)|FAIL" lista_unica
run_test "$GDDL/test_gddl_staging.sql" "OK|FALLA|RESUMEN" gddl_staging
run_test "$GDDL/test_gddl_permissions.sql" "OK|FALLA|RESUMEN" gddl_permisos
echo "== hecho"
