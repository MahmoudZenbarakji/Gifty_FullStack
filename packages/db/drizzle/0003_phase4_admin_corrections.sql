-- Project GIFTY — Phase 4: company admin realm, maker-checker corrections, compensating entries.
-- Forward-only: this migration only adds objects (plus one CHECK on approval_requests, which holds
-- no production rows before this phase).

-- A partner Redeem that is voided leaves its card permanently unusable with a zero balance.
-- (The new enum value is only compared as text below: it cannot be used in the transaction that adds it.)
ALTER TYPE "gift_card_status" ADD VALUE IF NOT EXISTS 'voided';

ALTER TABLE "gift_cards" ADD CONSTRAINT "chk_gift_cards_voided_zero"
  CHECK ("status"::text <> 'voided' OR "balance_minor" = 0);

-- Admin sessions expire after a short idle period; the API refreshes last_seen_at while in use.
ALTER TABLE "sessions" ADD COLUMN "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL;

-- =============================================================================
-- Maker-checker hardening (approval_requests)
-- =============================================================================

ALTER TABLE "approval_requests" ADD COLUMN "decided_by_admin_id" uuid;
ALTER TABLE "approval_requests" ADD COLUMN "executed_ledger_tx_id" uuid;
ALTER TABLE "approval_requests" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;

ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_decided_by_admin_id_users_id_fk"
  FOREIGN KEY ("decided_by_admin_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_executed_ledger_tx_id_fk"
  FOREIGN KEY ("executed_ledger_tx_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "approval_requests" ADD CONSTRAINT "chk_approval_requests_reason_present"
  CHECK (char_length(btrim("reason")) > 0);

-- Every status carries exactly the decision columns it needs. Approve/reject are always taken by
-- an admin other than the requester; only the requester may cancel.
ALTER TABLE "approval_requests" ADD CONSTRAINT "chk_approval_requests_decision_consistency" CHECK (
  ("status" = 'pending'
     AND "decided_at" IS NULL AND "decided_by_admin_id" IS NULL
     AND "approved_by_admin_id" IS NULL AND "executed_ledger_tx_id" IS NULL)
  OR ("status" = 'approved'
     AND "decided_at" IS NOT NULL AND "approved_by_admin_id" IS NOT NULL
     AND "decided_by_admin_id" = "approved_by_admin_id"
     AND "executed_ledger_tx_id" IS NOT NULL)
  OR ("status" = 'rejected'
     AND "decided_at" IS NOT NULL AND "decided_by_admin_id" IS NOT NULL
     AND "decided_by_admin_id" <> "requested_by_admin_id"
     AND "approved_by_admin_id" IS NULL AND "executed_ledger_tx_id" IS NULL
     AND "decision_reason" IS NOT NULL AND char_length(btrim("decision_reason")) > 0)
  OR ("status" = 'cancelled'
     AND "decided_at" IS NOT NULL AND "decided_by_admin_id" = "requested_by_admin_id"
     AND "approved_by_admin_id" IS NULL AND "executed_ledger_tx_id" IS NULL)
);

-- At most one open request per correction target (no parallel duplicate corrections).
CREATE UNIQUE INDEX "uq_approval_requests_pending_target"
  ON "approval_requests" USING btree ("action_type", "target_type", "target_id")
  WHERE "status" = 'pending';
CREATE INDEX "idx_approval_requests_created_at" ON "approval_requests" USING btree ("created_at");
CREATE INDEX "idx_approval_requests_target" ON "approval_requests" USING btree ("target_type", "target_id");

-- Requests are never deleted, and only a pending request may change, and then only its decision.
CREATE OR REPLACE FUNCTION gifty_approval_request_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Table approval_requests is append-only; DELETE operations are prohibited';
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'approval_requests row % is already %; decided requests are append-only', OLD.id, OLD.status;
  END IF;
  IF NEW.action_type IS DISTINCT FROM OLD.action_type
     OR NEW.target_type IS DISTINCT FROM OLD.target_type
     OR NEW.target_id IS DISTINCT FROM OLD.target_id
     OR NEW.payload_json IS DISTINCT FROM OLD.payload_json
     OR NEW.before_snapshot_json IS DISTINCT FROM OLD.before_snapshot_json
     OR NEW.after_preview_json IS DISTINCT FROM OLD.after_preview_json
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.requested_by_admin_id IS DISTINCT FROM OLD.requested_by_admin_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'approval_requests row %: only the decision columns may change', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_approval_requests_guard
  BEFORE UPDATE OR DELETE ON approval_requests
  FOR EACH ROW EXECUTE FUNCTION gifty_approval_request_guard();

-- =============================================================================
-- Card balance corrections (append-only, one per approved request)
-- =============================================================================

CREATE TABLE "card_balance_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"approval_request_id" uuid NOT NULL,
	"kind" varchar(32) NOT NULL,
	"gift_card_id" uuid NOT NULL,
	"merchant_id" uuid NOT NULL,
	"delta_minor" bigint NOT NULL,
	"balance_before_minor" bigint NOT NULL,
	"balance_after_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"card_deduction_id" uuid,
	"partner_payment_code_id" uuid,
	"ledger_transaction_id" uuid NOT NULL,
	"requested_by_admin_id" uuid NOT NULL,
	"approved_by_admin_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_balance_corrections_approval_request_id_unique" UNIQUE("approval_request_id"),
	CONSTRAINT "card_balance_corrections_ledger_transaction_id_unique" UNIQUE("ledger_transaction_id"),
	CONSTRAINT "card_balance_corrections_card_deduction_id_unique" UNIQUE("card_deduction_id"),
	CONSTRAINT "card_balance_corrections_partner_payment_code_id_unique" UNIQUE("partner_payment_code_id"),
	CONSTRAINT "chk_card_balance_corrections_kind" CHECK (
		("kind" = 'balance_adjustment' AND "card_deduction_id" IS NULL AND "partner_payment_code_id" IS NULL)
		OR ("kind" = 'deduction_reversal' AND "card_deduction_id" IS NOT NULL AND "partner_payment_code_id" IS NULL AND "delta_minor" > 0)
		OR ("kind" = 'redeem_void' AND "partner_payment_code_id" IS NOT NULL AND "card_deduction_id" IS NULL AND "delta_minor" < 0 AND "balance_after_minor" = 0)
	),
	CONSTRAINT "chk_card_balance_corrections_delta_nonzero" CHECK ("delta_minor" <> 0),
	CONSTRAINT "chk_card_balance_corrections_balance_math" CHECK (
		"balance_before_minor" + "delta_minor" = "balance_after_minor" AND "balance_after_minor" >= 0
	),
	CONSTRAINT "chk_card_balance_corrections_two_admins" CHECK ("requested_by_admin_id" <> "approved_by_admin_id")
);

ALTER TABLE "card_balance_corrections" ADD CONSTRAINT "card_balance_corrections_approval_request_id_fk"
  FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "card_balance_corrections" ADD CONSTRAINT "card_balance_corrections_card_merchant_fk"
  FOREIGN KEY ("gift_card_id", "merchant_id") REFERENCES "public"."gift_cards"("id", "merchant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "card_balance_corrections" ADD CONSTRAINT "card_balance_corrections_card_deduction_id_fk"
  FOREIGN KEY ("card_deduction_id") REFERENCES "public"."card_deductions"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "card_balance_corrections" ADD CONSTRAINT "card_balance_corrections_partner_payment_code_id_fk"
  FOREIGN KEY ("partner_payment_code_id") REFERENCES "public"."partner_payment_codes"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "card_balance_corrections" ADD CONSTRAINT "card_balance_corrections_ledger_transaction_id_fk"
  FOREIGN KEY ("ledger_transaction_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "card_balance_corrections" ADD CONSTRAINT "card_balance_corrections_requested_by_fk"
  FOREIGN KEY ("requested_by_admin_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "card_balance_corrections" ADD CONSTRAINT "card_balance_corrections_approved_by_fk"
  FOREIGN KEY ("approved_by_admin_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;

CREATE INDEX "idx_card_balance_corrections_card" ON "card_balance_corrections" USING btree ("gift_card_id", "created_at");

CREATE TRIGGER trg_card_balance_corrections_immutable
  BEFORE UPDATE OR DELETE ON card_balance_corrections
  FOR EACH ROW EXECUTE FUNCTION gifty_prevent_mutation();
