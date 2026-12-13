-- Project GIFTY: gift share tokens + recipient opened state (Track A).
-- Forward-only, additive. Tokens are opaque high-entropy links; no card code is stored here.
ALTER TABLE "gift_cards" ADD COLUMN "share_token" varchar(64);
ALTER TABLE "gift_cards" ADD COLUMN "gift_opened_at" timestamp with time zone;
ALTER TABLE "gift_cards" ADD CONSTRAINT "gift_cards_share_token_unique" UNIQUE("share_token");
CREATE INDEX "idx_gift_cards_share_token" ON "gift_cards" USING btree ("share_token");
