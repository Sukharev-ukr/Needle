#!/usr/bin/env bash
# Checks the local stack: Prism, Azurite queues, SQL schema and row-level security.
# Usage: npm run local:smoke (after npm run local:up)
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck disable=SC1091
set -a; source .env; set +a

fail() { echo "FAIL: $*" >&2; exit 1; }

echo "1. Prism mock"
curl -fsS http://127.0.0.1:4010/api/v1/health | grep -q '"status":"ok"' || fail "Prism health"

echo "2. Azurite queues"
node scripts/local/init-azurite.mjs --check >/dev/null || fail "queues missing in Azurite"

sql() {
  docker compose exec -T sql /opt/mssql-tools18/bin/sqlcmd -C -b -S localhost \
    -U "$1" -P "$2" -d "${NOVA_DB:-nova}" -h -1 -W -Q "SET NOCOUNT ON; $3"
}
APP=(nova_app "$NOVA_APP_PASSWORD")
A=11111111-1111-4111-8111-111111111111
B=22222222-2222-4222-8222-222222222222

echo "3. SQL: migration applied"
[[ "$(sql sa "$MSSQL_SA_PASSWORD" "SELECT COUNT(*) FROM dbo.schema_migrations WHERE version = '0001_shared_schema';")" == "1" ]] \
  || fail "migration 0001 not applied"

echo "4. RLS: no tenant in session context sees 0 rows"
[[ "$(sql "${APP[@]}" "SELECT COUNT(*) FROM nova.session_records;")" == "0" ]] || fail "rows visible without tenant"

echo "5. RLS: tenant A sees only its own 2 rows"
[[ "$(sql "${APP[@]}" "EXEC sp_set_session_context N'tenant_id', '$A'; SELECT COUNT(*) FROM nova.session_records;")" == "2" ]] \
  || fail "tenant A row count"

echo "6. RLS: tenant A cannot insert a row for tenant B"
if sql "${APP[@]}" "EXEC sp_set_session_context N'tenant_id', '$A';
  INSERT INTO nova.session_records (tenant_id, event_id, age_bracket, mode, completed, duration_s, app_version, session_hour, received_hour)
  VALUES ('$B', NEWID(), 2, 'b', 1, 10, '0.1.0', '2026-11-24T13:00:00', '2026-11-24T13:00:00');" >/tmp/nova-smoke-rls.txt 2>&1; then
  fail "cross-tenant insert was allowed"
fi
grep -q "Msg 33504" /tmp/nova-smoke-rls.txt || fail "insert failed, but not on the RLS block predicate: $(cat /tmp/nova-smoke-rls.txt)"

echo "7. Duplicate event_id raises 2627 (ADR-0003)"
out=$(sql "${APP[@]}" "EXEC sp_set_session_context N'tenant_id', '$A';
  INSERT INTO nova.session_records (tenant_id, event_id, age_bracket, mode, completed, duration_s, app_version, session_hour, received_hour)
  VALUES ('$A', 'a0000000-0000-4000-8000-000000000001', 2, 'b', 1, 10, '0.1.0', '2026-11-24T13:00:00', '2026-11-24T13:00:00');" 2>&1 || true)
grep -q "Msg 2627" <<<"$out" || fail "duplicate did not raise 2627: $out"

echo "OK: local stack works"
