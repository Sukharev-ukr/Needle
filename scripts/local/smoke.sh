#!/usr/bin/env bash
# Checks the local stack: Prism, Azurite queues, SQL schema and row-level security.
# Usage: npm run local:smoke (after npm run local:up)
set -euo pipefail
cd "$(dirname "$0")/../.."

# Read .env as KEY=value data (never executed as shell).
while IFS='=' read -r key value; do
  [[ "$key" =~ ^[A-Z_][A-Z0-9_]*$ ]] && printf -v "$key" '%s' "$value"
done < <(grep -E '^[A-Z_][A-Z0-9_]*=' .env)

fail() { echo "FAIL: $*" >&2; exit 1; }
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT

echo "1. Prism mock"
curl -fsS http://127.0.0.1:4010/api/v1/health | grep -q '"status":"ok"' || fail "Prism health"

echo "2. Azurite queues"
node scripts/local/init-azurite.mjs --check >/dev/null || fail "queues missing in Azurite"

sql() {
  docker compose exec -T sql /opt/mssql-tools18/bin/sqlcmd -C -b -S localhost \
    -U "$1" -P "$2" -d "${NOVA_DB:-nova}" -h -1 -W -Q "SET NOCOUNT ON; $3"
}
SA=(sa "$MSSQL_SA_PASSWORD")
APP=(nova_app "$NOVA_APP_PASSWORD")
A=11111111-1111-4111-8111-111111111111
B=22222222-2222-4222-8222-222222222222
# Runs a query as the RLS-bound reader, optionally with a tenant in the session context.
as_reader() {
  local ctx=""
  [[ -n "$1" ]] && ctx="EXEC sp_set_session_context N'tenant_id', '$1';"
  sql "${SA[@]}" "EXECUTE AS USER = 'nova_smoke_reader'; $ctx $2; REVERT;"
}

echo "3. SQL: migration applied"
[[ "$(sql "${SA[@]}" "SELECT COUNT(*) FROM dbo.schema_migrations WHERE version = '0001_shared_schema';")" == "1" ]] \
  || fail "migration 0001 not applied"

echo "4. RLS: no tenant in session context sees 0 rows"
[[ "$(as_reader "" "SELECT COUNT(*) FROM nova.session_records")" == "0" ]] || fail "rows visible without tenant"

echo "5. RLS: tenant A sees its seeded rows and no other tenant's rows"
[[ "$(as_reader "$A" "SELECT COUNT(*) FROM nova.session_records WHERE tenant_id <> '$A'")" == "0" ]] \
  || fail "tenant A sees another tenant's rows"
[[ "$(as_reader "$A" "SELECT COUNT(*) FROM nova.session_records WHERE event_id IN ('a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002')")" == "2" ]] \
  || fail "tenant A cannot see its own seeded rows"

echo "6. RLS: the Processor login cannot insert a row for another tenant"
if sql "${APP[@]}" "EXEC sp_set_session_context N'tenant_id', '$A';
  INSERT INTO nova.session_records (tenant_id, event_id, age_bracket, mode, completed, duration_s, app_version, session_hour, received_hour)
  VALUES ('$B', NEWID(), 2, 'b', 1, 10, '0.1.0', '2026-11-24T13:00:00', '2026-11-24T13:00:00');" >"$tmp" 2>&1; then
  fail "cross-tenant insert was allowed"
fi
grep -q "Msg 33504" "$tmp" || fail "insert failed, but not on the RLS block predicate: $(cat "$tmp")"

echo "7. Duplicate event_id raises 2627 (ADR-0003)"
sql "${APP[@]}" "EXEC sp_set_session_context N'tenant_id', '$A';
  INSERT INTO nova.session_records (tenant_id, event_id, age_bracket, mode, completed, duration_s, app_version, session_hour, received_hour)
  VALUES ('$A', 'a0000000-0000-4000-8000-000000000001', 2, 'b', 1, 10, '0.1.0', '2026-11-24T13:00:00', '2026-11-24T13:00:00');" >"$tmp" 2>&1 || true
grep -q "Msg 2627" "$tmp" || fail "duplicate did not raise 2627: $(cat "$tmp")"

echo "8. The Processor login cannot read records (insert only)"
if sql "${APP[@]}" "SELECT COUNT(*) FROM nova.session_records;" >"$tmp" 2>&1; then
  fail "nova_app can SELECT records"
fi

echo "9. The Retention login sees all tenants"
[[ "$(sql nova_retention_app "$NOVA_RETENTION_PASSWORD" "SELECT COUNT(DISTINCT tenant_id) FROM nova.session_records;")" -ge 2 ]] \
  || fail "retention login does not see all tenants"

echo "OK: local stack works"
