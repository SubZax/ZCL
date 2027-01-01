#!/usr/bin/env bash
# Caducidad y concurrencia de gddl_apply_run. SOLO staging local (zcl_lu). Nunca producción.
set -euo pipefail
export PGHOST=${PGHOST:-/tmp/pgfase0} PGPORT=${PGPORT:-55432} PGUSER=${PGUSER:-postgres}
DB=${DB:-zcl_lu}
[ "$DB" = "zcl_lu" ] || { echo "Solo zcl_lu"; exit 2; }
ADMIN=11111111-1111-1111-1111-111111111111
ps() { psql -d "$DB" -v ON_ERROR_STOP=1 -Atq "$@"; }
ps -c "insert into public.admins (user_id) values ('$ADMIN') on conflict do nothing;" >/dev/null
JWT="select set_config('request.jwt.claims', json_build_object('sub','$ADMIN')::text, false);"

# 1. Vista previa caducada (31 min) => rechazo
RID=$(ps -c "insert into public.gddl_sync_runs(created_by,payload,created_at) values (null,'{\"expected_pos\":{},\"order_ids\":[],\"catalog\":[],\"updates\":[]}', now()-interval '31 minutes') returning id;")
out=$(ps -c "$JWT select public.gddl_apply_run($RID);" 2>&1 || true)
echo "$out" | grep -q "caducada" && echo "PASS caducidad: vista previa de hace 31 min rechazada" || { echo "FAIL caducidad: $out"; exit 1; }

# 2. Dos aplicaciones concurrentes de la misma vista previa: solo una aplica
RID=$(ps -c "insert into public.gddl_sync_runs(created_by,payload) values (null,'{\"expected_pos\":{},\"order_ids\":[],\"catalog\":[],\"updates\":[]}') returning id;")
( ps -c "$JWT begin; select public.gddl_apply_run($RID); select pg_sleep(3); commit;" >/tmp/conc_a.out 2>&1 ) &
sleep 1
START=$(date +%s)
B=$(ps -c "$JWT select public.gddl_apply_run($RID);" 2>&1 || true)
END=$(date +%s); wait
echo "$B" | grep -q "no aplicable" && [ $((END-START)) -ge 1 ] \
  && echo "PASS concurrencia: la segunda aplicación espera y se rechaza (no se aplica dos veces)" \
  || { echo "FAIL concurrencia: $B"; cat /tmp/conc_a.out; exit 1; }

# 3. Movimiento manual concurrente: apply espera al bloqueo de levels
( ps -c "begin; lock table public.levels in share row exclusive mode; select pg_sleep(3); commit;" >/dev/null 2>&1 ) &
sleep 1; START=$(date +%s)
RID=$(ps -c "insert into public.gddl_sync_runs(created_by,payload) values (null,'{\"expected_pos\":{},\"order_ids\":[],\"catalog\":[],\"updates\":[]}') returning id;")
ps -c "$JWT select public.gddl_apply_run($RID);" >/dev/null 2>&1 || true
END=$(date +%s); wait
[ $((END-START)) -ge 2 ] && echo "PASS bloqueo: la aplicación espera a un movimiento manual en curso" || { echo "FAIL bloqueo (esperó $((END-START))s)"; exit 1; }
echo "RESUMEN caducidad y concurrencia: OK"
