#!/usr/bin/env bash
# Applies infra/sql/NNNN_*.sql in order, once each, then local users and seed data.
# Runs inside the sql-init container (SQL Server image, which has sqlcmd).
set -euo pipefail

SQLCMD=(/opt/mssql-tools18/bin/sqlcmd -C -b -S "${SQL_HOST:-sql}" -U sa -P "${MSSQL_SA_PASSWORD:?}")
DB="${NOVA_DB:-nova}"

# Values are substituted into SQL text, so allow only safe characters.
[[ "${DB}" =~ ^[A-Za-z0-9_]+$ ]] || { echo "NOVA_DB may only contain letters, digits and _" >&2; exit 1; }
for var in NOVA_APP_PASSWORD NOVA_RETENTION_PASSWORD; do
  [[ "${!var:?$var is not set}" != *"'"* ]] || { echo "$var must not contain a single quote" >&2; exit 1; }
done

echo "Creating database ${DB} if missing"
"${SQLCMD[@]}" -Q "IF DB_ID(N'${DB}') IS NULL CREATE DATABASE [${DB}];"

"${SQLCMD[@]}" -d "${DB}" -Q "
IF OBJECT_ID(N'dbo.schema_migrations') IS NULL
  CREATE TABLE dbo.schema_migrations (
    version    varchar(100) NOT NULL PRIMARY KEY,
    applied_at datetime2(0) NOT NULL DEFAULT SYSUTCDATETIME()
  );"

shopt -s nullglob
for file in /migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  version="$(basename "${file}" .sql)"
  applied="$("${SQLCMD[@]}" -d "${DB}" -h -1 -W -Q "SET NOCOUNT ON; SELECT COUNT(*) FROM dbo.schema_migrations WHERE version = N'${version}';")"
  if [[ "${applied//[[:space:]]/}" == "1" ]]; then
    echo "skip  ${version}"
    continue
  fi
  echo "apply ${version}"
  # One connection, one transaction: the migration and its version row commit together.
  # On any error sqlcmd -b exits, the connection closes and SQL Server rolls everything back.
  tx="$(mktemp)"
  {
    printf 'SET XACT_ABORT ON;\nBEGIN TRANSACTION;\nGO\n'
    cat "${file}"
    printf "\nGO\nINSERT INTO dbo.schema_migrations (version) VALUES (N'%s');\nCOMMIT TRANSACTION;\nGO\n" "${version}"
  } >"${tx}"
  "${SQLCMD[@]}" -d "${DB}" -i "${tx}"
  rm -f "${tx}"
done

echo "Local users and seed data"
"${SQLCMD[@]}" -v NOVA_DB="${DB}" NOVA_APP_PASSWORD="${NOVA_APP_PASSWORD}" \
  NOVA_RETENTION_PASSWORD="${NOVA_RETENTION_PASSWORD}" -i /local-sql/local-users.sql
"${SQLCMD[@]}" -v NOVA_DB="${DB}" -i /local-sql/seed.sql
echo "SQL ready"
