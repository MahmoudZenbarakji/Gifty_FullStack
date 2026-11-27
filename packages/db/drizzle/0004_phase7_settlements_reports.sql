-- Project GIFTY — Phase 7: settlements (maker-checker) and reporting.
-- Forward-only: adds enum values, commission columns, two settlement tables and their guards.
-- (New enum values are never used in this migration: they cannot be used in the transaction that
-- adds them. The one-off repair of already-voided Redeems lives in runMigrations' post step.)

-- A voided Redeem now leaves its order and payment code in an explicit terminal "voided" state.
ALTER TYPE "order_status" ADD VALUE IF NOT EXISTS 'voided';
ALTER TYPE "payment_code_status" ADD VALUE IF NOT EXISTS 'voided';

CREATE TYPE "settlement_kind" AS ENUM ('partner_cash', 'merchant_payout');
CREATE TYPE "settlement_status" AS ENUM ('proposed', 'approved', 'settled', 'rejected', 'cancelled');

-- Commission rates in basis points (100 = 1%). Zero until the contract sets a rate.
ALTER TABLE "partners" ADD COLUMN "commission_bps" integer DEFAULT 0 NOT NULL;
ALTER TABLE "partners" ADD CONSTRAINT "chk_partners_commission_bps" CHECK ("commission_bps" BETWEEN 0 AND 9999);
ALTER TABLE "merchants" ADD COLUMN "commission_bps" integer DEFAULT 0 NOT NULL;
ALTER TABLE "merchants" ADD CONSTRAINT "chk_merchants_commission_bps" CHECK ("commission_bps" BETWEEN 0 AND 9999);

CREATE SEQUENCE "settlement_number_seq" START 1;

-- =============================================================================
-- settlements
-- =============================================================================

CREATE TABLE "settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"settlement_number" varchar(24) DEFAULT 'ST-' || lpad(nextval('settlement_number_seq')::text, 8, '0') NOT NULL,
	"kind" "settlement_kind" NOT NULL,
	"partner_id" uuid,
	"merchant_id" uuid,
	"currency_code" char(3) NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"status" "settlement_status" DEFAULT 'proposed' NOT NULL,
	"item_count" integer NOT NULL,
	"gross_minor" bigint NOT NULL,
	"commission_bps" integer NOT NULL,
	"commission_minor" bigint NOT NULL,
	"net_minor" bigint NOT NULL,
	"reason" text NOT NULL,
	"requested_by_admin_id" uuid NOT NULL,
	"approved_by_admin_id" uuid,
	"decided_by_admin_id" uuid,
	"decision_reason" text,
	"decided_at" timestamp with time zone,
	"approval_ledger_tx_id" uuid,
	"settled_by_admin_id" uuid,
	"settled_at" timestamp with time zone,
	"payment_reference" varchar(120),
	"settlement_ledger_tx_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settlements_settlement_number_unique" UNIQUE("settlement_number"),
	CONSTRAINT "chk_settlements_subject" CHECK (
		("kind" = 'partner_cash' AND "partner_id" IS NOT NULL AND "merchant_id" IS NULL)
		OR ("kind" = 'merchant_payout' AND "merchant_id" IS NOT NULL AND "partner_id" IS NULL)
	),
	CONSTRAINT "chk_settlements_period" CHECK ("period_end" > "period_start"),
	CONSTRAINT "chk_settlements_items_positive" CHECK ("item_count" > 0),
	CONSTRAINT "chk_settlements_amount_math" CHECK (
		"gross_minor" > 0 AND "commission_minor" >= 0 AND "net_minor" > 0
		AND "gross_minor" = "commission_minor" + "net_minor"
	),
	CONSTRAINT "chk_settlements_commission_bps" CHECK ("commission_bps" BETWEEN 0 AND 9999),
	CONSTRAINT "chk_settlements_reason_present" CHECK (char_length(btrim("reason")) > 0),
	CONSTRAINT "chk_settlements_no_self_approval" CHECK (
		"approved_by_admin_id" IS NULL OR "requested_by_admin_id" <> "approved_by_admin_id"
	),
	CONSTRAINT "chk_settlements_decision_consistency" CHECK (
		("status" = 'proposed'
			AND "decided_at" IS NULL AND "decided_by_admin_id" IS NULL
			AND "approved_by_admin_id" IS NULL AND "approval_ledger_tx_id" IS NULL
			AND "settled_at" IS NULL AND "settled_by_admin_id" IS NULL
			AND "payment_reference" IS NULL AND "settlement_ledger_tx_id" IS NULL)
		OR ("status" = 'approved'
			AND "decided_at" IS NOT NULL AND "approved_by_admin_id" IS NOT NULL
			AND "decided_by_admin_id" = "approved_by_admin_id"
			AND "approval_ledger_tx_id" IS NOT NULL
			AND "settled_at" IS NULL AND "settled_by_admin_id" IS NULL
			AND "payment_reference" IS NULL AND "settlement_ledger_tx_id" IS NULL)
		OR ("status" = 'settled'
			AND "decided_at" IS NOT NULL AND "approved_by_admin_id" IS NOT NULL
			AND "decided_by_admin_id" = "approved_by_admin_id"
			AND "approval_ledger_tx_id" IS NOT NULL
			AND "settled_at" IS NOT NULL AND "settled_by_admin_id" IS NOT NULL
			AND "payment_reference" IS NOT NULL AND char_length(btrim("payment_reference")) > 0
			AND "settlement_ledger_tx_id" IS NOT NULL)
		OR ("status" = 'rejected'
			AND "decided_at" IS NOT NULL AND "decided_by_admin_id" IS NOT NULL
			AND "decided_by_admin_id" <> "requested_by_admin_id"
			AND "approved_by_admin_id" IS NULL AND "approval_ledger_tx_id" IS NULL
			AND "decision_reason" IS NOT NULL AND char_length(btrim("decision_reason")) > 0
			AND "settled_at" IS NULL AND "settlement_ledger_tx_id" IS NULL)
		OR ("status" = 'cancelled'
			AND "decided_at" IS NOT NULL AND "decided_by_admin_id" = "requested_by_admin_id"
			AND "approved_by_admin_id" IS NULL AND "approval_ledger_tx_id" IS NULL
			AND "settled_at" IS NULL AND "settlement_ledger_tx_id" IS NULL)
	)
);

ALTER TABLE "settlements" ADD CONSTRAINT "settlements_partner_id_fk"
  FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_merchant_id_fk"
  FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_requested_by_fk"
  FOREIGN KEY ("requested_by_admin_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_approved_by_fk"
  FOREIGN KEY ("approved_by_admin_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_decided_by_fk"
  FOREIGN KEY ("decided_by_admin_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_settled_by_fk"
  FOREIGN KEY ("settled_by_admin_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_approval_ledger_tx_id_fk"
  FOREIGN KEY ("approval_ledger_tx_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_settlement_ledger_tx_id_fk"
  FOREIGN KEY ("settlement_ledger_tx_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE restrict ON UPDATE no action;

CREATE INDEX "idx_settlements_status" ON "settlements" USING btree ("status");
CREATE INDEX "idx_settlements_partner" ON "settlements" USING btree ("partner_id", "created_at");
CREATE INDEX "idx_settlements_merchant" ON "settlements" USING btree ("merchant_id", "created_at");
CREATE INDEX "idx_settlements_created_at" ON "settlements" USING btree ("created_at");

-- Settlements are never deleted. Only the forward transitions proposed -> approved | rejected |
-- cancelled and approved -> settled are allowed, and only the decision/settlement columns change.
CREATE OR REPLACE FUNCTION gifty_settlement_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Table settlements is append-only; DELETE operations are prohibited';
  END IF;
  IF NEW.settlement_number IS DISTINCT FROM OLD.settlement_number
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.partner_id IS DISTINCT FROM OLD.partner_id
     OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
     OR NEW.period_start IS DISTINCT FROM OLD.period_start
     OR NEW.period_end IS DISTINCT FROM OLD.period_end
     OR NEW.item_count IS DISTINCT FROM OLD.item_count
     OR NEW.gross_minor IS DISTINCT FROM OLD.gross_minor
     OR NEW.commission_bps IS DISTINCT FROM OLD.commission_bps
     OR NEW.commission_minor IS DISTINCT FROM OLD.commission_minor
     OR NEW.net_minor IS DISTINCT FROM OLD.net_minor
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.requested_by_admin_id IS DISTINCT FROM OLD.requested_by_admin_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'settlements row %: the batch contents are immutable once proposed', OLD.id;
  END IF;
  IF NOT (
    (OLD.status = 'proposed' AND NEW.status IN ('approved', 'rejected', 'cancelled'))
    OR (OLD.status = 'approved' AND NEW.status = 'settled')
  ) THEN
    RAISE EXCEPTION 'settlements row %: illegal transition % -> %', OLD.id, OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_settlements_guard
  BEFORE UPDATE OR DELETE ON settlements
  FOR EACH ROW EXECUTE FUNCTION gifty_settlement_guard();

-- =============================================================================
-- settlement_items
-- =============================================================================

CREATE TABLE "settlement_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"settlement_id" uuid NOT NULL,
	"partner_payment_code_id" uuid,
	"card_deduction_id" uuid,
	"amount_minor" bigint NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_settlement_items_one_target" CHECK (
		("partner_payment_code_id" IS NOT NULL AND "card_deduction_id" IS NULL)
		OR ("partner_payment_code_id" IS NULL AND "card_deduction_id" IS NOT NULL)
	),
	CONSTRAINT "chk_settlement_items_amount_positive" CHECK ("amount_minor" > 0),
	CONSTRAINT "chk_settlement_items_release_consistency" CHECK (
		("active" AND "released_at" IS NULL) OR (NOT "active" AND "released_at" IS NOT NULL)
	)
);

ALTER TABLE "settlement_items" ADD CONSTRAINT "settlement_items_settlement_id_fk"
  FOREIGN KEY ("settlement_id") REFERENCES "public"."settlements"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "settlement_items" ADD CONSTRAINT "settlement_items_partner_payment_code_id_fk"
  FOREIGN KEY ("partner_payment_code_id") REFERENCES "public"."partner_payment_codes"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "settlement_items" ADD CONSTRAINT "settlement_items_card_deduction_id_fk"
  FOREIGN KEY ("card_deduction_id") REFERENCES "public"."card_deductions"("id") ON DELETE restrict ON UPDATE no action;

CREATE INDEX "idx_settlement_items_settlement" ON "settlement_items" USING btree ("settlement_id");
CREATE INDEX "idx_settlement_items_payment_code" ON "settlement_items" USING btree ("partner_payment_code_id");
CREATE INDEX "idx_settlement_items_deduction" ON "settlement_items" USING btree ("card_deduction_id");

-- The same redeem or deduction can sit in at most one live (active) settlement.
CREATE UNIQUE INDEX "uq_settlement_items_active_payment_code"
  ON "settlement_items" USING btree ("partner_payment_code_id")
  WHERE "active" AND "partner_payment_code_id" IS NOT NULL;
CREATE UNIQUE INDEX "uq_settlement_items_active_deduction"
  ON "settlement_items" USING btree ("card_deduction_id")
  WHERE "active" AND "card_deduction_id" IS NOT NULL;

-- Serialises "add an item to a settlement" against "void/reverse that item". Both sides take the
-- same per-item advisory lock and then re-read, so exactly one of them wins even under READ COMMITTED.
CREATE OR REPLACE FUNCTION gifty_settlement_item_lock_key(item_id uuid)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
AS $$ SELECT hashtextextended('gifty_settlement_item:' || item_id::text, 0) $$;

CREATE OR REPLACE FUNCTION gifty_settlement_item_insert_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  s settlements%ROWTYPE;
  target_id uuid := COALESCE(NEW.partner_payment_code_id, NEW.card_deduction_id);
BEGIN
  SELECT * INTO s FROM settlements WHERE id = NEW.settlement_id;
  IF s.id IS NULL OR s.status <> 'proposed' THEN
    RAISE EXCEPTION 'settlement_items: items can only be added to a proposed settlement';
  END IF;
  IF NOT NEW.active THEN
    RAISE EXCEPTION 'settlement_items: new items must be active';
  END IF;

  PERFORM pg_advisory_xact_lock(gifty_settlement_item_lock_key(target_id));

  IF NEW.partner_payment_code_id IS NOT NULL THEN
    IF s.kind <> 'partner_cash' THEN
      RAISE EXCEPTION 'settlement_items: a payment code can only be settled in a partner_cash settlement';
    END IF;
    IF EXISTS (SELECT 1 FROM card_balance_corrections k WHERE k.partner_payment_code_id = NEW.partner_payment_code_id) THEN
      RAISE EXCEPTION 'settlement_items: payment code % was voided', NEW.partner_payment_code_id
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM partner_payment_codes c
      WHERE c.id = NEW.partner_payment_code_id
        AND c.status::text = 'paid'
        AND c.redeemed_partner_id = s.partner_id
        AND c.currency_code = s.currency_code
        AND c.amount_minor = NEW.amount_minor
        AND c.redeemed_at >= s.period_start AND c.redeemed_at < s.period_end
    ) THEN
      RAISE EXCEPTION 'settlement_items: payment code % is not a paid redeem of this partner and period', NEW.partner_payment_code_id;
    END IF;
  ELSE
    IF s.kind <> 'merchant_payout' THEN
      RAISE EXCEPTION 'settlement_items: a deduction can only be settled in a merchant_payout settlement';
    END IF;
    IF EXISTS (SELECT 1 FROM card_balance_corrections k WHERE k.card_deduction_id = NEW.card_deduction_id) THEN
      RAISE EXCEPTION 'settlement_items: deduction % was reversed', NEW.card_deduction_id
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM card_deductions d
      WHERE d.id = NEW.card_deduction_id
        AND d.merchant_id = s.merchant_id
        AND d.currency_code = s.currency_code
        AND d.amount_minor = NEW.amount_minor
        AND d.spent_at >= s.period_start AND d.spent_at < s.period_end
    ) THEN
      RAISE EXCEPTION 'settlement_items: deduction % does not belong to this merchant and period', NEW.card_deduction_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_settlement_items_insert_guard
  BEFORE INSERT ON settlement_items
  FOR EACH ROW EXECUTE FUNCTION gifty_settlement_item_insert_guard();

-- Items are never deleted; the only change allowed is releasing one (active -> inactive) while its
-- settlement is rejected or cancelled.
CREATE OR REPLACE FUNCTION gifty_settlement_item_update_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Table settlement_items is append-only; DELETE operations are prohibited';
  END IF;
  IF NEW.settlement_id IS DISTINCT FROM OLD.settlement_id
     OR NEW.partner_payment_code_id IS DISTINCT FROM OLD.partner_payment_code_id
     OR NEW.card_deduction_id IS DISTINCT FROM OLD.card_deduction_id
     OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'settlement_items row %: only releasing an item is allowed', OLD.id;
  END IF;
  IF NOT (OLD.active AND NOT NEW.active) THEN
    RAISE EXCEPTION 'settlement_items row %: only active -> released is allowed', OLD.id;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM settlements s WHERE s.id = OLD.settlement_id AND s.status IN ('rejected', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'settlement_items row %: items of a live or settled settlement cannot be released', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_settlement_items_update_guard
  BEFORE UPDATE OR DELETE ON settlement_items
  FOR EACH ROW EXECUTE FUNCTION gifty_settlement_item_update_guard();

-- A void or reversal of an item already inside a live settlement is refused (the settlement must
-- be rejected/cancelled first, or the money has already moved and a manual adjustment is needed).
CREATE OR REPLACE FUNCTION gifty_correction_settlement_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target_id uuid := COALESCE(NEW.partner_payment_code_id, NEW.card_deduction_id);
BEGIN
  IF target_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(gifty_settlement_item_lock_key(target_id));
  IF EXISTS (
    SELECT 1 FROM settlement_items i
    WHERE i.active
      AND (i.partner_payment_code_id = NEW.partner_payment_code_id
           OR i.card_deduction_id = NEW.card_deduction_id)
  ) THEN
    RAISE EXCEPTION 'card_balance_corrections: the target is part of a live settlement'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_card_balance_corrections_settlement_guard
  BEFORE INSERT ON card_balance_corrections
  FOR EACH ROW EXECUTE FUNCTION gifty_correction_settlement_guard();
