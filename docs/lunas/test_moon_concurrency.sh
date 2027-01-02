#!/usr/bin/env bash
# Pruebas de concurrencia de las correcciones de lunas. SOLO STAGING: usa una copia desechable (zcl_conc) de zcl_lu.
# Uso: PGHOST=/tmp/pgfase0 PGPORT=55432 bash test_moon_concurrency.sh   (como el propietario de la base)
# Casos:
#   K1. Dos solicitudes simultáneas sobre el mismo nivel: exactamente una queda pendiente.
#   K2. Dos aprobaciones simultáneas de la misma corrección: una aplica, la otra espera y se rechaza.
#   K3. Aprobación mientras otra sesión mantiene el bloqueo del nivel: espera, no se salta el bloqueo.
set -euo pipefail
export PGHOST=${PGHOST:-/tmp/pgfase0} PGPORT=${PGPORT:-55432} PGUSER=${PGUSER:-postgres}
DB=zcl_conc; SRC=zcl_lu
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
A=11111111-2222-3333-4444-555555555555   # solicita y aprueba (en la semilla)
B=11111111-1111-1111-1111-111111111111   # aprueba
ok() { echo "PASS $*"; }
fail() { echo "FAIL $*"; exit 1; }

psql -d postgres -qc "drop database if exists $DB"
psql -d postgres -qc "create database $DB template $SRC"
psql -d $DB -v ON_ERROR_STOP=1 -q <<SQL
insert into public.admins (user_id) select v from (values ('$B'::uuid)) x(v)
  where not exists (select 1 from public.admins a where a.user_id = x.v);
insert into public.admin_capabilities (user_id, capability) values ('$A','moon_request'), ('$A','moon_approve'), ('$B','moon_approve')
  on conflict do nothing;
SQL
L=$(psql -d $DB -Atc "select id from public.levels where difficulty='Easy Demon' order by pos limit 1")
OLD=$(psql -d $DB -Atc "select moon_value from public.levels where id=$L")
NEW=$(( OLD >= 30 ? OLD - 7 : OLD + 7 ))

# Sesión de usuario: rol authenticated y JWT del usuario indicado
session_head() { printf "set role authenticated;\nselect set_config('request.jwt.claims', json_build_object('sub','%s')::text, false);\n" "$1"; }

# ---- K1: dos solicitudes simultáneas sobre el mismo nivel
for i in 1 2; do
  { session_head "$A"; echo "select public.admin_request_moon_correction($L, $((NEW + i)), 'Solicitud concurrente número $i');"; } > "$TMP/req$i.sql"
done
psql -d $DB -X -v ON_ERROR_STOP=0 -q -f "$TMP/req1.sql" > "$TMP/req1.out" 2>&1 &
psql -d $DB -X -v ON_ERROR_STOP=0 -q -f "$TMP/req2.sql" > "$TMP/req2.out" 2>&1 &
wait
PEND=$(psql -d $DB -Atc "select count(*) from public.moon_corrections where level_id=$L and status='pending'")
ERRS=$(cat "$TMP/req1.out" "$TMP/req2.out" | grep -c "hay una corrección pendiente" || true)
[ "$PEND" = 1 ] && [ "$ERRS" = 1 ] && ok "K1 una sola solicitud pendiente (la segunda rechazada por índice único)" \
  || fail "K1 pendientes=$PEND errores=$ERRS"
CID=$(psql -d $DB -Atc "select id from public.moon_corrections where level_id=$L and status='pending'")
TARGET=$(psql -d $DB -Atc "select new_value from public.moon_corrections where id=$CID")

# ---- K2: dos aprobaciones simultáneas
{ session_head "$B"; echo "begin;"; echo "select public.admin_decide_moon_correction($CID, true, 'aprobación concurrente 1');"
  echo "select pg_sleep(2);"; echo "commit;"; } > "$TMP/ap1.sql"
{ session_head "$B"; echo "select pg_sleep(0.5);"; echo "select public.admin_decide_moon_correction($CID, true, 'aprobación concurrente 2');"; } > "$TMP/ap2.sql"
T0=$(date +%s.%N)
psql -d $DB -X -q -f "$TMP/ap1.sql" > "$TMP/ap1.out" 2>&1 &
psql -d $DB -X -q -f "$TMP/ap2.sql" > "$TMP/ap2.out" 2>&1 &
wait
T1=$(date +%s.%N)
APPLIED=$(psql -d $DB -Atc "select moon_value from public.levels where id=$L")
AUD=$(psql -d $DB -Atc "select count(*) from public.moon_value_audit where correction_id=$CID")
STAT=$(psql -d $DB -Atc "select status from public.moon_corrections where id=$CID")
ERR2=$(grep -c "ya no está pendiente" "$TMP/ap2.out" || true)
WAITED=$(python3 -c "print(1 if float('$T1')-float('$T0')>=1.5 else 0)")
[ "$APPLIED" = "$TARGET" ] && [ "$AUD" = 1 ] && [ "$STAT" = approved ] && [ "$ERR2" = 1 ] && [ "$WAITED" = 1 ] \
  && ok "K2 aprobación única: valor $OLD→$TARGET, una auditoría, la segunda espera y se rechaza" \
  || fail "K2 valor=$APPLIED auditorías=$AUD estado=$STAT rechazo2=$ERR2 espera=$WAITED"

# ---- K3: una aprobación espera a otra transacción que tiene el bloqueo del nivel
{ session_head "$A"; echo "select public.admin_request_moon_correction($L, $((NEW - 1 == OLD ? NEW + 2 : NEW - 1)), 'Solicitud para prueba de bloqueo');"; } > "$TMP/req3.sql"
psql -d $DB -X -q -f "$TMP/req3.sql" > "$TMP/req3.out" 2>&1
CID3=$(psql -d $DB -Atc "select id from public.moon_corrections where level_id=$L and status='pending'")
{ echo "begin; lock table public.levels in share row exclusive mode; select pg_sleep(2); commit;"; } > "$TMP/lock.sql"
{ session_head "$B"; echo "select public.admin_decide_moon_correction($CID3, true, 'tras bloqueo');"; } > "$TMP/ap3.sql"
T0=$(date +%s.%N)
psql -d $DB -X -q -f "$TMP/lock.sql" > /dev/null 2>&1 &
sleep 0.5
psql -d $DB -X -q -f "$TMP/ap3.sql" > "$TMP/ap3.out" 2>&1 || true
T1=$(date +%s.%N)
wait
WAIT3=$(python3 -c "print(1 if float('$T1')-float('$T0')>=1.0 else 0)")
STAT3=$(psql -d $DB -Atc "select status from public.moon_corrections where id=$CID3")
[ "$WAIT3" = 1 ] && [ "$STAT3" = approved ] && ok "K3 la aprobación espera el bloqueo de la tabla y luego aplica" \
  || fail "K3 espera=$WAIT3 estado=$STAT3 salida=$(tail -2 "$TMP/ap3.out")"

echo "RESUMEN concurrencia de lunas: OK"
