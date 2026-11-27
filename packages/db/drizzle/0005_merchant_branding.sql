-- Project GIFTY: merchant storefront branding for the customer catalog.
-- Forward-only, additive: nullable columns, so existing merchants keep working (the web falls back to a neutral look).
ALTER TABLE "merchants" ADD COLUMN "category" varchar(40);
ALTER TABLE "merchants" ADD COLUMN "brand_color" varchar(7);
ALTER TABLE "merchants" ADD CONSTRAINT "chk_merchants_brand_color" CHECK ("brand_color" IS NULL OR "brand_color" ~ '^#[0-9A-Fa-f]{6}$');
