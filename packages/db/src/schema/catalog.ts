import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { tenantStatusEnum } from './enums';
import { merchants } from './tenants';

/**
 * Admin-editable storefront category used by the customer catalog filters.
 * Merchants reference a category by slug (`merchants.category`); labels live here so
 * Mahmmmoud can add a category without shipping code or i18n JSON.
 */
export const catalogCategories = pgTable(
  'catalog_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: varchar('slug', { length: 40 }).notNull().unique(),
    nameAr: varchar('name_ar', { length: 120 }).notNull(),
    nameEn: varchar('name_en', { length: 120 }).notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    status: tenantStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('chk_catalog_categories_slug', sql`${table.slug} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'`),
    index('idx_catalog_categories_status_sort').on(table.status, table.sortOrder),
  ],
);

/**
 * Gift card product sold for a merchant. Amount rules (fixed denominations and/or a custom
 * range) are enforced server-side at order creation; the currency always comes from here.
 */
export const giftCardProducts = pgTable(
  'gift_card_products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'restrict' }),
    nameAr: varchar('name_ar', { length: 200 }).notNull(),
    nameEn: varchar('name_en', { length: 200 }).notNull(),
    descriptionAr: text('description_ar'),
    descriptionEn: text('description_en'),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    fixedAmountsJson: jsonb('fixed_amounts_json').notNull().default(sql`'[]'::jsonb`),
    allowCustomAmount: boolean('allow_custom_amount').notNull().default(true),
    minAmountMinor: bigint('min_amount_minor', { mode: 'bigint' }).notNull(),
    maxAmountMinor: bigint('max_amount_minor', { mode: 'bigint' }).notNull(),
    validityDays: integer('validity_days').notNull().default(365),
    status: tenantStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('chk_gift_card_products_min_positive', sql`${table.minAmountMinor} > 0`),
    check('chk_gift_card_products_max_gte_min', sql`${table.maxAmountMinor} >= ${table.minAmountMinor}`),
    check('chk_gift_card_products_validity', sql`${table.validityDays} > 0`),
    index('idx_gift_card_products_merchant_id').on(table.merchantId),
  ],
);
