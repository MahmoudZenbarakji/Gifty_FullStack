import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { tenantStatusEnum } from './enums';

export const merchants = pgTable(
  'merchants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: varchar('slug', { length: 120 }).notNull().unique(),
    legalName: varchar('legal_name', { length: 200 }).notNull(),
    displayNameAr: varchar('display_name_ar', { length: 200 }).notNull(),
    displayNameEn: varchar('display_name_en', { length: 200 }).notNull(),
    countryCode: char('country_code', { length: 2 }).notNull().default('SY'),
    currencyCode: char('currency_code', { length: 3 }).notNull().default('SYP'),
    /** Platform commission on settled deductions, in basis points (100 = 1%). */
    commissionBps: integer('commission_bps').notNull().default(0),
    /** Storefront category slug (cafe, sweets, books, ...) shown as a filter in the customer catalog. */
    category: varchar('category', { length: 40 }),
    /** Brand accent `#RRGGBB` used for the placeholder cover artwork until real images exist. */
    brandColor: varchar('brand_color', { length: 7 }),
    status: tenantStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_merchants_status').on(table.status)],
);

export const merchantBranches = pgTable(
  'merchant_branches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'restrict' }),
    code: varchar('code', { length: 64 }).notNull(),
    nameAr: varchar('name_ar', { length: 200 }).notNull(),
    nameEn: varchar('name_en', { length: 200 }).notNull(),
    city: varchar('city', { length: 120 }).notNull(),
    address: text('address'),
    status: tenantStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_merchant_branches_merchant_id').on(table.merchantId),
    unique('uq_merchant_branches_id_merchant').on(table.id, table.merchantId),
  ],
);

export const partners = pgTable(
  'partners',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: varchar('slug', { length: 120 }).notNull().unique(),
    legalName: varchar('legal_name', { length: 200 }).notNull(),
    displayNameAr: varchar('display_name_ar', { length: 200 }).notNull(),
    displayNameEn: varchar('display_name_en', { length: 200 }).notNull(),
    countryCode: char('country_code', { length: 2 }).notNull().default('SY'),
    currencyCode: char('currency_code', { length: 3 }).notNull().default('SYP'),
    dailyCashLimitMinor: bigint('daily_cash_limit_minor', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    totalCashLimitMinor: bigint('total_cash_limit_minor', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /** Fee the partner keeps from the cash it collects, in basis points (100 = 1%). */
    commissionBps: integer('commission_bps').notNull().default(0),
    status: tenantStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_partners_status').on(table.status)],
);

export const partnerShops = pgTable(
  'partner_shops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id, { onDelete: 'restrict' }),
    code: varchar('code', { length: 64 }).notNull(),
    nameAr: varchar('name_ar', { length: 200 }).notNull(),
    nameEn: varchar('name_en', { length: 200 }).notNull(),
    city: varchar('city', { length: 120 }).notNull(),
    address: text('address'),
    openingHours: varchar('opening_hours', { length: 200 }),
    status: tenantStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_partner_shops_partner_id').on(table.partnerId)],
);
