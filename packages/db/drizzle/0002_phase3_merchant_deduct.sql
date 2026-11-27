-- Project GIFTY — Phase 3: merchant card deductions (partial use, append-only, DB-enforced scope).
-- Forward-only: this migration only adds objects.

-- A card can only be deducted against its own merchant: the deduction FK targets (id, merchant_id).
ALTER TABLE "gift_cards" ADD CONSTRAINT "uq_gift_cards_id_merchant" UNIQUE ("id", "merchant_id");

ALTER TABLE "merchant_branches" ADD CONSTRAINT "uq_merchant_branches_id_merchant" UNIQUE ("id", "merchant_id");

-- A fully used card has no balance left (and the reverse is handled by the application state machine).
ALTER TABLE "gift_cards" ADD CONSTRAINT "chk_gift_cards_fully_used_zero"
  CHECK ("status" <> 'fully_used' OR "balance_minor" = 0);

CREATE SEQUENCE "deduction_receipt_seq" AS bigint START WITH 100001;

CREATE TABLE "card_deductions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_number" varchar(24) DEFAULT 'GR-' || lpad(nextval('deduction_receipt_seq')::text, 8, '0') NOT NULL,
	"gift_card_id" uuid NOT NULL,
	"merchant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"deducted_by_user_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"balance_before_minor" bigint NOT NULL,
	"balance_after_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"spent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reference" varchar(120),
	"ledger_transaction_id" uuid NOT NULL,
	"idempotency_key" varchar(128) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_deductions_receipt_number_unique" UNIQUE("receipt_number"),
	CONSTRAINT "card_deductions_ledger_transaction_id_unique" UNIQUE("ledger_transaction_id"),
	CONSTRAINT "chk_card_deductions_amount_positive" CHECK ("amount_minor" > 0),
	CONSTRAINT "chk_card_deductions_balance_math" CHECK (
		"balance_before_minor" - "amount_minor" = "balance_after_minor" AND "balance_after_minor" >= 0
	)
);

ALTER TABLE "card_deductions" ADD CONSTRAINT "card_deductions_card_merchant_fk"
  FOREIGN KEY ("gift_card_id", "merchant_id") REFERENCES "public"."gift_cards"("id", "merchant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "card_deductions" ADD CONSTRAINT "card_deductions_branch_merchant_fk"
  FOREIGN KEY ("branch_id", "merchant_id") REFERENCES "public"."merchant_branches"("id", "merchant_id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "card_deductions" ADD CONSTRAINT "card_deductions_deducted_by_user_id_users_id_fk"
  FOREIGN KEY ("deducted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "card_deductions" ADD CONSTRAINT "card_deductions_ledger_transaction_id_fk"
  FOREIGN KEY ("ledger_transaction_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE restrict ON UPDATE no action;

CREATE INDEX "idx_card_deductions_card" ON "card_deductions" USING btree ("gift_card_id", "created_at");
CREATE INDEX "idx_card_deductions_merchant_branch" ON "card_deductions" USING btree ("merchant_id", "branch_id", "created_at");

-- Deductions are append-only: a mistaken deduction is corrected by a compensating entry (Phase 4).
CREATE TRIGGER trg_card_deductions_immutable
  BEFORE UPDATE OR DELETE ON card_deductions
  FOR EACH ROW EXECUTE FUNCTION gifty_prevent_mutation();

