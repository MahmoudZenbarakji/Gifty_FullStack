import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  index,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { giftCardProducts } from './catalog';
import {
  orderStatusEnum,
  paymentCodeStatusEnum,
  paymentIntentStatusEnum,
  paymentMethodEnum,
} from './enums';
import { merchants, partners, partnerShops } from './tenants';
import { users } from './auth';

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderNumber: varchar('order_number', { length: 24 }).notNull().unique(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => giftCardProducts.id, { onDelete: 'restrict' }),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'restrict' }),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    status: orderStatusEnum('status').notNull().default('pending_payment'),
    paymentMethod: paymentMethodEnum('payment_method'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('chk_orders_amount_positive', sql`${table.amountMinor} > 0`),
    check(
      'chk_orders_paid_has_timestamp',
      sql`${table.status} <> 'paid' OR ${table.paidAt} IS NOT NULL`,
    ),
    index('idx_orders_customer_created').on(table.customerId, table.createdAt),
    index('idx_orders_status').on(table.status),
  ],
);

export const paymentIntents = pgTable(
  'payment_intents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'restrict' }),
    provider: varchar('provider', { length: 64 }).notNull(),
    rail: paymentMethodEnum('rail').notNull(),
    mode: varchar('mode', { length: 8 }).notNull(),
    providerIntentId: varchar('provider_intent_id', { length: 128 }).notNull(),
    status: paymentIntentStatusEnum('status').notNull().default('initiated'),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_payment_intents_provider_intent').on(table.provider, table.providerIntentId),
    index('idx_payment_intents_order_id').on(table.orderId),
  ],
);

/** Verified provider events. UNIQUE (provider, event_id) makes duplicate deliveries a no-op. */
export const paymentWebhooks = pgTable(
  'payment_webhooks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    provider: varchar('provider', { length: 64 }).notNull(),
    eventId: varchar('event_id', { length: 128 }).notNull(),
    eventType: varchar('event_type', { length: 64 }).notNull(),
    providerIntentId: varchar('provider_intent_id', { length: 128 }).notNull(),
    outcome: varchar('outcome', { length: 32 }).notNull(),
    payloadJson: jsonb('payload_json').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uq_payment_webhooks_event').on(table.provider, table.eventId)],
);

export const partnerPaymentCodes = pgTable(
  'partner_payment_codes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .unique()
      .references(() => orders.id, { onDelete: 'restrict' }),
    code: varchar('code', { length: 16 }).notNull().unique(),
    status: paymentCodeStatusEnum('status').notNull().default('pending'),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
    redeemedByUserId: uuid('redeemed_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    redeemedShopId: uuid('redeemed_shop_id').references(() => partnerShops.id, {
      onDelete: 'restrict',
    }),
    redeemedPartnerId: uuid('redeemed_partner_id').references(() => partners.id, {
      onDelete: 'restrict',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('chk_partner_payment_codes_amount_positive', sql`${table.amountMinor} > 0`),
    check(
      'chk_partner_payment_codes_paid_has_redeemer',
      sql`${table.status} <> 'paid' OR (${table.redeemedAt} IS NOT NULL AND ${table.redeemedByUserId} IS NOT NULL AND ${table.redeemedShopId} IS NOT NULL AND ${table.redeemedPartnerId} IS NOT NULL)`,
    ),
    index('idx_partner_payment_codes_status_expiry').on(table.status, table.expiresAt),
    index('idx_partner_payment_codes_partner_redeemed').on(table.redeemedPartnerId, table.redeemedAt),
    index('idx_partner_payment_codes_shop_redeemed').on(table.redeemedShopId, table.redeemedAt),
  ],
);

