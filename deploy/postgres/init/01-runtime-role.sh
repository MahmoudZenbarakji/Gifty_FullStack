#!/bin/sh
# Runs once, when the Postgres data directory is first created.
# Creates the least-privilege runtime role. Table-level grants (including the append-only
# revokes on ledger and audit tables) are applied by the migrate job via GIFTY_RUNTIME_ROLE.
set -eu

: "${GIFTY_APP_PASSWORD:?GIFTY_APP_PASSWORD must be set}"

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$GIFTY_APP_PASSWORD" -v dbname="$POSTGRES_DB" <<'SQL'
SELECT 'CREATE ROLE gifty_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gifty_app')
\gexec

ALTER ROLE gifty_app PASSWORD :'app_password';
REVOKE CONNECT ON DATABASE :"dbname" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"dbname" TO gifty_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO gifty_app;
SQL
