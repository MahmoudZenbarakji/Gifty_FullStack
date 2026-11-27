-- Project GIFTY — Phase 1 Foundation Schema
-- PostgreSQL 16+
-- Includes DB-enforced append-only immutability on ledger & audit tables
-- and DB-enforced two-admin maker-checker constraint on approval_requests.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE auth_realm AS ENUM (
  'customer',
  'merchant_staff',
  'partner_staff',
  'company_admin'
);

CREATE TYPE app_role AS ENUM (
  'customer',
  'merchant_cashier',
  'merchant_branch_manager',
  'merchant_admin',
  'partner_cashier',
  'partner_shop_manager',
  'partner_admin',
  'company_super_admin',
  'company_operations',
  'company_finance',
  'company_support',
  'company_risk_fraud',
  'company_auditor'
);

CREATE TYPE user_status AS ENUM ('active', 'suspended', 'anonymized');
CREATE TYPE tenant_status AS ENUM ('active', 'suspended', 'contract_ended');
CREATE TYPE ledger_account_type AS ENUM ('asset', 'liability', 'revenue', 'expense', 'equity');
CREATE TYPE ledger_entry_direction AS ENUM ('debit', 'credit');
CREATE TYPE approval_status AS ENUM ('pending', 'approved', 'rejected', 'cancelled');
CREATE TYPE audit_outcome AS ENUM ('success', 'failure', 'denied');
CREATE TYPE idempotency_status AS ENUM ('in_progress', 'completed', 'failed');
CREATE TYPE outbox_status AS ENUM ('pending', 'published', 'failed');

-- =============================================================================
-- Tenants (Merchants, Branches, Partners, Shops)
-- =============================================================================

CREATE TABLE merchants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(120) NOT NULL UNIQUE,
  legal_name VARCHAR(200) NOT NULL,
  display_name_ar VARCHAR(200) NOT NULL,
  display_name_en VARCHAR(200) NOT NULL,
  country_code CHAR(2) NOT NULL DEFAULT 'SY',
  currency_code CHAR(3) NOT NULL DEFAULT 'SYP',
  status tenant_status NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_merchants_status ON merchants (status);

CREATE TABLE merchant_branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE RESTRICT,
  code VARCHAR(64) NOT NULL,
  name_ar VARCHAR(200) NOT NULL,
  name_en VARCHAR(200) NOT NULL,
  city VARCHAR(120) NOT NULL,
  address TEXT,
  status tenant_status NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_merchant_branches_merchant_id ON merchant_branches (merchant_id);

CREATE TABLE partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(120) NOT NULL UNIQUE,
  legal_name VARCHAR(200) NOT NULL,
  display_name_ar VARCHAR(200) NOT NULL,
  display_name_en VARCHAR(200) NOT NULL,
  country_code CHAR(2) NOT NULL DEFAULT 'SY',
  currency_code CHAR(3) NOT NULL DEFAULT 'SYP',
  daily_cash_limit_minor BIGINT NOT NULL DEFAULT 0 CHECK (daily_cash_limit_minor >= 0),
  total_cash_limit_minor BIGINT NOT NULL DEFAULT 0 CHECK (total_cash_limit_minor >= 0),
  status tenant_status NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_partners_status ON partners (status);

CREATE TABLE partner_shops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  code VARCHAR(64) NOT NULL,
  name_ar VARCHAR(200) NOT NULL,
  name_en VARCHAR(200) NOT NULL,
  city VARCHAR(120) NOT NULL,
  address TEXT,
  opening_hours VARCHAR(200),
  status tenant_status NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_partner_shops_partner_id ON partner_shops (partner_id);

-- =============================================================================
-- Multi-Realm Auth, Roles & Sessions
-- =============================================================================

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  realm auth_realm NOT NULL,
  email VARCHAR(255),
  phone VARCHAR(32),
  display_name VARCHAR(160),
  password_hash TEXT,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  totp_secret_encrypted TEXT,
  preferred_locale VARCHAR(8) NOT NULL DEFAULT 'ar',
  status user_status NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_users_realm_email ON users (realm, email);
CREATE UNIQUE INDEX uq_users_realm_phone ON users (realm, phone);
CREATE INDEX idx_users_realm_status ON users (realm, status);

CREATE TABLE user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  realm auth_realm NOT NULL,
  role app_role NOT NULL,
  merchant_id UUID REFERENCES merchants(id) ON DELETE RESTRICT,
  branch_id UUID REFERENCES merchant_branches(id) ON DELETE RESTRICT,
  partner_id UUID REFERENCES partners(id) ON DELETE RESTRICT,
  shop_id UUID REFERENCES partner_shops(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_user_roles_user_id ON user_roles (user_id);
CREATE INDEX idx_user_roles_merchant_id ON user_roles (merchant_id);
CREATE INDEX idx_user_roles_partner_id ON user_roles (partner_id);

CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  realm auth_realm NOT NULL,
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  totp_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ip_address VARCHAR(64),
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_sessions_user_id ON sessions (user_id);
CREATE INDEX idx_sessions_expires_at ON sessions (expires_at);

-- =============================================================================
-- Double-Entry Append-Only Ledger
-- =============================================================================

CREATE TABLE ledger_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(96) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  account_type ledger_account_type NOT NULL,
  currency_code CHAR(3) NOT NULL,
  merchant_id UUID REFERENCES merchants(id) ON DELETE RESTRICT,
  partner_id UUID REFERENCES partners(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_ledger_accounts_type ON ledger_accounts (account_type);
CREATE INDEX idx_ledger_accounts_merchant_id ON ledger_accounts (merchant_id);
CREATE INDEX idx_ledger_accounts_partner_id ON ledger_accounts (partner_id);

CREATE TABLE ledger_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tx_type VARCHAR(64) NOT NULL,
  reference_type VARCHAR(64) NOT NULL,
  reference_id VARCHAR(128) NOT NULL,
  currency_code CHAR(3) NOT NULL,
  description TEXT NOT NULL,
  reversal_of_tx_id UUID REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
  created_by_actor_id VARCHAR(128) NOT NULL,
  created_by_realm auth_realm NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_ledger_transactions_ref ON ledger_transactions (reference_type, reference_id);
CREATE INDEX idx_ledger_transactions_created_at ON ledger_transactions (created_at);

CREATE TABLE ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES ledger_transactions(id) ON DELETE RESTRICT,
  account_id UUID NOT NULL REFERENCES ledger_accounts(id) ON DELETE RESTRICT,
  direction ledger_entry_direction NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_ledger_entries_tx_id ON ledger_entries (transaction_id);
CREATE INDEX idx_ledger_entries_account_id ON ledger_entries (account_id);

-- =============================================================================
-- Maker-Checker Approvals (Two-Admin Rule Enforced at DB Level)
-- =============================================================================

CREATE TABLE approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action_type VARCHAR(64) NOT NULL,
  target_type VARCHAR(64) NOT NULL,
  target_id VARCHAR(128) NOT NULL,
  payload_json JSONB NOT NULL,
  before_snapshot_json JSONB NOT NULL,
  after_preview_json JSONB NOT NULL,
  reason TEXT NOT NULL,
  status approval_status NOT NULL DEFAULT 'pending',
  requested_by_admin_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by_admin_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  decision_reason TEXT,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_approval_requests_no_self_approval
    CHECK (approved_by_admin_id IS NULL OR requested_by_admin_id <> approved_by_admin_id)
);
CREATE INDEX idx_approval_requests_status ON approval_requests (status);
CREATE INDEX idx_approval_requests_requester ON approval_requests (requested_by_admin_id);

-- =============================================================================
-- Append-Only Audit Log, Idempotency Keys, Transactional Outbox
-- =============================================================================

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  correlation_id VARCHAR(128) NOT NULL,
  actor_id VARCHAR(128) NOT NULL,
  actor_realm auth_realm NOT NULL,
  actor_role VARCHAR(64) NOT NULL,
  tenant_type VARCHAR(32),
  tenant_id UUID,
  branch_or_shop_id UUID,
  action VARCHAR(128) NOT NULL,
  target_type VARCHAR(64),
  target_id VARCHAR(128),
  outcome audit_outcome NOT NULL,
  ip_address VARCHAR(64),
  user_agent TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_logs_created_at ON audit_logs (created_at);
CREATE INDEX idx_audit_logs_actor ON audit_logs (actor_realm, actor_id);
CREATE INDEX idx_audit_logs_action ON audit_logs (action);
CREATE INDEX idx_audit_logs_correlation_id ON audit_logs (correlation_id);

CREATE TABLE idempotency_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_realm auth_realm NOT NULL,
  actor_id VARCHAR(128) NOT NULL,
  endpoint VARCHAR(160) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  request_hash VARCHAR(128) NOT NULL,
  status idempotency_status NOT NULL DEFAULT 'in_progress',
  response_status INTEGER,
  response_body_json JSONB,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_idempotency_scope_key
  ON idempotency_keys (actor_realm, actor_id, endpoint, idempotency_key);
CREATE INDEX idx_idempotency_expires_at ON idempotency_keys (expires_at);

CREATE TABLE outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  aggregate_type VARCHAR(64) NOT NULL,
  aggregate_id VARCHAR(128) NOT NULL,
  event_type VARCHAR(128) NOT NULL,
  payload_json JSONB NOT NULL,
  correlation_id VARCHAR(128) NOT NULL,
  status outbox_status NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_outbox_pending ON outbox_events (status, available_at);
CREATE INDEX idx_outbox_aggregate ON outbox_events (aggregate_type, aggregate_id);

-- =============================================================================
-- Append-Only Immutability Triggers (DB-level guard against UPDATE / DELETE)
-- =============================================================================

CREATE OR REPLACE FUNCTION gifty_prevent_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % operations are prohibited', TG_TABLE_NAME, TG_OP;
END;
$$;

CREATE TRIGGER trg_ledger_transactions_immutable
  BEFORE UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION gifty_prevent_mutation();

CREATE TRIGGER trg_ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION gifty_prevent_mutation();

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION gifty_prevent_mutation();
