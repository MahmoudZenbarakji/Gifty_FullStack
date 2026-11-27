-- Project GIFTY — Phase 2 schema: catalog, orders, payments, partner payment codes,
-- gift cards, OTP challenges, plus DB-enforced ledger integrity triggers.
-- Forward-only: this migration only adds objects.

CREATE TYPE "public"."gift_card_status" AS ENUM('active', 'partially_used', 'fully_used', 'expired', 'blocked');

CREATE TYPE "public"."order_status" AS ENUM('pending_payment', 'paid', 'cancelled', 'expired');

CREATE TYPE "public"."otp_channel" AS ENUM('sms', 'email');

CREATE TYPE "public"."payment_code_status" AS ENUM('pending', 'paid', 'expired', 'cancelled');

CREATE TYPE "public"."payment_intent_status" AS ENUM('initiated', 'succeeded', 'failed');

CREATE TYPE "public"."payment_method" AS ENUM('bank_card', 'syriatel_cash', 'mtn_cash', 'shamcash', 'partner_cash');

CREATE TABLE "gift_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"owner_customer_id" uuid NOT NULL,
	"merchant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"code_hash" varchar(64) NOT NULL,
	"code_encrypted" text NOT NULL,
	"code_key_version" integer NOT NULL,
	"code_last4" char(4) NOT NULL,
	"status" "gift_card_status" DEFAULT 'active' NOT NULL,
	"face_value_minor" bigint NOT NULL,
	"balance_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gift_cards_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "gift_cards_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "chk_gift_cards_face_positive" CHECK ("gift_cards"."face_value_minor" > 0),
	CONSTRAINT "chk_gift_cards_balance_bounds" CHECK ("gift_cards"."balance_minor" >= 0 AND "gift_cards"."balance_minor" <= "gift_cards"."face_value_minor")
);

CREATE TABLE "gift_card_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"name_ar" varchar(200) NOT NULL,
	"name_en" varchar(200) NOT NULL,
	"description_ar" text,
	"description_en" text,
	"currency_code" char(3) NOT NULL,
	"fixed_amounts_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"allow_custom_amount" boolean DEFAULT true NOT NULL,
	"min_amount_minor" bigint NOT NULL,
	"max_amount_minor" bigint NOT NULL,
	"validity_days" integer DEFAULT 365 NOT NULL,
	"status" "tenant_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_gift_card_products_min_positive" CHECK ("gift_card_products"."min_amount_minor" > 0),
	CONSTRAINT "chk_gift_card_products_max_gte_min" CHECK ("gift_card_products"."max_amount_minor" >= "gift_card_products"."min_amount_minor"),
	CONSTRAINT "chk_gift_card_products_validity" CHECK ("gift_card_products"."validity_days" > 0)
);

CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_number" varchar(24) NOT NULL,
	"customer_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"merchant_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"status" "order_status" DEFAULT 'pending_payment' NOT NULL,
	"payment_method" "payment_method",
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_order_number_unique" UNIQUE("order_number"),
	CONSTRAINT "chk_orders_amount_positive" CHECK ("orders"."amount_minor" > 0),
	CONSTRAINT "chk_orders_paid_has_timestamp" CHECK ("orders"."status" <> 'paid' OR "orders"."paid_at" IS NOT NULL)
);

CREATE TABLE "partner_payment_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"code" varchar(16) NOT NULL,
	"status" "payment_code_status" DEFAULT 'pending' NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"redeemed_at" timestamp with time zone,
	"redeemed_by_user_id" uuid,
	"redeemed_shop_id" uuid,
	"redeemed_partner_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_payment_codes_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "partner_payment_codes_code_unique" UNIQUE("code"),
	CONSTRAINT "chk_partner_payment_codes_amount_positive" CHECK ("partner_payment_codes"."amount_minor" > 0),
	CONSTRAINT "chk_partner_payment_codes_paid_has_redeemer" CHECK ("partner_payment_codes"."status" <> 'paid' OR ("partner_payment_codes"."redeemed_at" IS NOT NULL AND "partner_payment_codes"."redeemed_by_user_id" IS NOT NULL AND "partner_payment_codes"."redeemed_shop_id" IS NOT NULL AND "partner_payment_codes"."redeemed_partner_id" IS NOT NULL))
);

CREATE TABLE "payment_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"provider" varchar(64) NOT NULL,
	"rail" "payment_method" NOT NULL,
	"mode" varchar(8) NOT NULL,
	"provider_intent_id" varchar(128) NOT NULL,
	"status" "payment_intent_status" DEFAULT 'initiated' NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "payment_webhooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" varchar(64) NOT NULL,
	"event_id" varchar(128) NOT NULL,
	"event_type" varchar(64) NOT NULL,
	"provider_intent_id" varchar(128) NOT NULL,
	"outcome" varchar(32) NOT NULL,
	"payload_json" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "otp_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"realm" "auth_realm" DEFAULT 'customer' NOT NULL,
	"channel" "otp_channel" NOT NULL,
	"destination" varchar(255) NOT NULL,
	"code_hash" varchar(64) NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"ip_address" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_owner_customer_id_users_id_fk" FOREIGN KEY ("owner_customer_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_product_id_gift_card_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."gift_card_products"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "gift_card_products" ADD CONSTRAINT "gift_card_products_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_users_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "orders" ADD CONSTRAINT "orders_product_id_gift_card_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."gift_card_products"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "orders" ADD CONSTRAINT "orders_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "partner_payment_codes" ADD CONSTRAINT "partner_payment_codes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "partner_payment_codes" ADD CONSTRAINT "partner_payment_codes_redeemed_by_user_id_users_id_fk" FOREIGN KEY ("redeemed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "partner_payment_codes" ADD CONSTRAINT "partner_payment_codes_redeemed_shop_id_partner_shops_id_fk" FOREIGN KEY ("redeemed_shop_id") REFERENCES "public"."partner_shops"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "partner_payment_codes" ADD CONSTRAINT "partner_payment_codes_redeemed_partner_id_partners_id_fk" FOREIGN KEY ("redeemed_partner_id") REFERENCES "public"."partners"("id") ON DELETE restrict ON UPDATE no action;

ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;

CREATE INDEX "idx_gift_cards_owner" ON "gift_cards" USING btree ("owner_customer_id","issued_at");

CREATE INDEX "idx_gift_cards_merchant" ON "gift_cards" USING btree ("merchant_id");

CREATE INDEX "idx_gift_card_products_merchant_id" ON "gift_card_products" USING btree ("merchant_id");

CREATE INDEX "idx_orders_customer_created" ON "orders" USING btree ("customer_id","created_at");

CREATE INDEX "idx_orders_status" ON "orders" USING btree ("status");

CREATE INDEX "idx_partner_payment_codes_status_expiry" ON "partner_payment_codes" USING btree ("status","expires_at");

CREATE INDEX "idx_partner_payment_codes_partner_redeemed" ON "partner_payment_codes" USING btree ("redeemed_partner_id","redeemed_at");

CREATE INDEX "idx_partner_payment_codes_shop_redeemed" ON "partner_payment_codes" USING btree ("redeemed_shop_id","redeemed_at");

CREATE UNIQUE INDEX "uq_payment_intents_provider_intent" ON "payment_intents" USING btree ("provider","provider_intent_id");

CREATE INDEX "idx_payment_intents_order_id" ON "payment_intents" USING btree ("order_id");

CREATE UNIQUE INDEX "uq_payment_webhooks_event" ON "payment_webhooks" USING btree ("provider","event_id");

CREATE INDEX "idx_otp_challenges_destination" ON "otp_challenges" USING btree ("realm","destination","created_at");

-- =============================================================================
-- Ledger integrity (DB-enforced): currency consistency + balanced at COMMIT.
-- =============================================================================

CREATE OR REPLACE FUNCTION gifty_ledger_entry_currency_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  account_currency CHAR(3);
  tx_currency CHAR(3);
BEGIN
  SELECT currency_code INTO account_currency FROM ledger_accounts WHERE id = NEW.account_id;
  SELECT currency_code INTO tx_currency FROM ledger_transactions WHERE id = NEW.transaction_id;
  IF account_currency IS DISTINCT FROM NEW.currency_code OR tx_currency IS DISTINCT FROM NEW.currency_code THEN
    RAISE EXCEPTION 'Ledger entry currency % must match account (%) and transaction (%)',
      NEW.currency_code, account_currency, tx_currency;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_ledger_entries_currency_guard
  BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION gifty_ledger_entry_currency_guard();

CREATE OR REPLACE FUNCTION gifty_assert_ledger_tx_balanced()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  tx_id UUID;
  entry_count INTEGER;
  imbalance NUMERIC;
BEGIN
  IF TG_TABLE_NAME = 'ledger_transactions' THEN
    tx_id := NEW.id;
  ELSE
    tx_id := NEW.transaction_id;
  END IF;

  SELECT COUNT(*),
         COALESCE(SUM(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END), 0)
    INTO entry_count, imbalance
    FROM ledger_entries WHERE transaction_id = tx_id;

  IF entry_count < 2 THEN
    RAISE EXCEPTION 'Ledger transaction % must have at least two entries (found %)', tx_id, entry_count;
  END IF;
  IF imbalance <> 0 THEN
    RAISE EXCEPTION 'Ledger transaction % is unbalanced by % minor units', tx_id, imbalance;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_ledger_transactions_balanced
  AFTER INSERT ON ledger_transactions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gifty_assert_ledger_tx_balanced();

CREATE CONSTRAINT TRIGGER trg_ledger_entries_balanced
  AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION gifty_assert_ledger_tx_balanced();

-- A card can be issued (and its issuance posted) at most once, whatever the retry path.
CREATE UNIQUE INDEX uq_ledger_tx_card_issue
  ON ledger_transactions (reference_type, reference_id)
  WHERE tx_type = 'card_issue';
