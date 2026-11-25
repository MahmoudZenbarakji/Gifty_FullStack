-- Local development role setup for PostgreSQL 16.
-- Separates schema-migration owner (gifty_migrator) from runtime app role (gifty_app).
-- In Syria test/prod environments, provision equivalent roles with distinct strong credentials.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gifty_app') THEN
    CREATE ROLE gifty_app LOGIN PASSWORD 'local_dev_only';
  END IF;
END
$$;

GRANT CONNECT ON DATABASE gifty_local TO gifty_app;
GRANT USAGE ON SCHEMA public TO gifty_app;

-- Default privileges for tables created by gifty_migrator:
-- Runtime role gets SELECT/INSERT/UPDATE/DELETE by default, while append-only tables
-- (ledger_transactions, ledger_entries, audit_logs) are additionally locked down by
-- BEFORE UPDATE OR DELETE triggers AND explicit REVOKE UPDATE, DELETE in production hardening.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO gifty_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO gifty_app;
