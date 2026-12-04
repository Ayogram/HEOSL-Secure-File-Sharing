#!/usr/bin/env bash
set -euo pipefail

# Executed automatically by the official PostgreSQL Docker entrypoint on first boot.
# Creates the least-privilege application role `heosl_app` so the running API & worker
# can only SELECT and INSERT into `audit_logs` (never UPDATE, DELETE, or TRUNCATE).

APP_USER="${POSTGRES_APP_USER:-heosl_app}"
APP_PASS="${POSTGRES_APP_PASSWORD:-change_me_app_password}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v db_name="$POSTGRES_DB" \
  -v app_user="$APP_USER" \
  -v app_pass="$APP_PASS" <<'EOSQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'app_user', :'app_pass')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_user')
\gexec

GRANT CONNECT ON DATABASE :"db_name" TO :"app_user";
GRANT USAGE ON SCHEMA public TO :"app_user";
EOSQL
