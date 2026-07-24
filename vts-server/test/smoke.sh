#!/usr/bin/env bash
# Self-contained smoke test: starts vts-server, exercises every endpoint
# category, then kills the server. Exits non-zero on any failure.
set -euo pipefail

cd "$(dirname "$0")/.."

PORT="${PORT:-3100}"
BASE="http://localhost:${PORT}"

echo "Starting vts-server on port ${PORT}..."
PORT="$PORT" node server.js > /tmp/vts-server-smoke.log 2>&1 &
SERVER_PID=$!
trap 'echo "Stopping server (pid $SERVER_PID)"; kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true' EXIT

# Wait for health check to come up (max ~5s).
for i in $(seq 1 25); do
  if curl -sf "${BASE}/health" > /dev/null 2>&1; then
    break
  fi
  sleep 0.2
done

fail() {
  echo "SMOKE TEST FAILED: $1"
  cat /tmp/vts-server-smoke.log
  exit 1
}

expect_status() {
  local expected="$1"; local actual="$2"; local msg="$3"
  if [ "$actual" != "$expected" ]; then
    fail "$msg (expected HTTP $expected, got $actual)"
  fi
}

echo "1) Health check"
code=$(curl -s -o /dev/null -w '%{http_code}' "${BASE}/health")
expect_status 200 "$code" "GET /health"

echo "2) Create table 'smoketable'"
code=$(curl -s -o /tmp/vts_out.json -w '%{http_code}' -X POST "${BASE}/api/tables" \
  -H 'Content-Type: application/json' \
  -d '{"name":"smoketable","columns":["username","password"]}')
expect_status 201 "$code" "POST /api/tables"

echo "3) Insert 3 rows"
for u in alice bob carol; do
  code=$(curl -s -o /tmp/vts_out.json -w '%{http_code}' -X POST "${BASE}/api/tables/smoketable/rows" \
    -H 'Content-Type: application/json' \
    -d "{\"username\":\"${u}\",\"password\":\"pw-${u}\"}")
  expect_status 201 "$code" "POST /api/tables/smoketable/rows (${u})"
done

echo "4) List rows, expect 3"
total=$(curl -s "${BASE}/api/tables/smoketable/rows" | node -e "process.stdin.on('data',d=>process.stdout.write(String(JSON.parse(d).total)))")
[ "$total" = "3" ] || fail "expected 3 rows, got ${total}"

echo "5) next-row x3 (distinct ids), then 4th call expects 404 ROWS_EXHAUSTED"
ids=""
for i in 1 2 3; do
  row_id=$(curl -sf -X POST "${BASE}/api/tables/smoketable/next-row" | node -e "process.stdin.on('data',d=>process.stdout.write(String(JSON.parse(d).row.id)))")
  ids="${ids} ${row_id}"
done
unique_count=$(echo "$ids" | tr ' ' '\n' | sort -u | grep -c . || true)
[ "$unique_count" = "3" ] || fail "next-row did not return 3 distinct ids (got:${ids})"

code=$(curl -s -o /tmp/vts_out.json -w '%{http_code}' -X POST "${BASE}/api/tables/smoketable/next-row")
expect_status 404 "$code" "4th POST /api/tables/smoketable/next-row should be exhausted"
grep -q ROWS_EXHAUSTED /tmp/vts_out.json || fail "expected ROWS_EXHAUSTED error code"

echo "6) Counter create/increment/decrement/reset"
curl -sf -X POST "${BASE}/api/counters" -H 'Content-Type: application/json' \
  -d '{"name":"smokeCounter","initial":0}' > /dev/null

val=$(curl -sf -X POST "${BASE}/api/counters/smokeCounter/increment" -H 'Content-Type: application/json' -d '{"by":5}' | node -e "process.stdin.on('data',d=>process.stdout.write(String(JSON.parse(d).value)))")
[ "$val" = "5" ] || fail "expected counter=5 after +5, got ${val}"

val=$(curl -sf -X POST "${BASE}/api/counters/smokeCounter/increment" -H 'Content-Type: application/json' -d '{"by":5}' | node -e "process.stdin.on('data',d=>process.stdout.write(String(JSON.parse(d).value)))")
[ "$val" = "10" ] || fail "expected counter=10 after another +5, got ${val}"

val=$(curl -sf -X POST "${BASE}/api/counters/smokeCounter/decrement" -H 'Content-Type: application/json' -d '{"by":3}' | node -e "process.stdin.on('data',d=>process.stdout.write(String(JSON.parse(d).value)))")
[ "$val" = "7" ] || fail "expected counter=7 after -3, got ${val}"

val=$(curl -sf -X PUT "${BASE}/api/counters/smokeCounter" -H 'Content-Type: application/json' -d '{"value":0}' | node -e "process.stdin.on('data',d=>process.stdout.write(String(JSON.parse(d).value)))")
[ "$val" = "0" ] || fail "expected counter=0 after reset, got ${val}"

echo "7) Save table to data/smoketable_smoke.json, delete table, load it back"
curl -sf -X POST "${BASE}/api/tables/smoketable/save" -H 'Content-Type: application/json' \
  -d '{"file":"smoketable_smoke.json"}' > /dev/null

curl -sf -X DELETE "${BASE}/api/tables/smoketable" > /dev/null

code=$(curl -s -o /dev/null -w '%{http_code}' "${BASE}/api/tables/smoketable")
expect_status 404 "$code" "table should be gone after delete"

curl -sf -X POST "${BASE}/api/tables/smoketable/load" -H 'Content-Type: application/json' \
  -d '{"file":"smoketable_smoke.json"}' > /dev/null

total=$(curl -sf "${BASE}/api/tables/smoketable/rows" | node -e "process.stdin.on('data',d=>process.stdout.write(String(JSON.parse(d).total)))")
[ "$total" = "3" ] || fail "expected 3 rows after reload, got ${total}"

echo "8) Cleanup"
curl -sf -X DELETE "${BASE}/api/tables/smoketable" > /dev/null
curl -sf -X DELETE "${BASE}/api/counters/smokeCounter" > /dev/null
rm -f "$(dirname "$0")/../data/smoketable_smoke.json"

echo "SMOKE TEST PASSED"
