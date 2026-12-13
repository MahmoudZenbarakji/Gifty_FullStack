import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { giftCardProducts } from './catalog';
import { users } from './auth';
import { giftCardStatusEnum } from './enums';
import { orders } from './commerce';
import { merchants } from './tenants';

/**
 * Issued gift cards. The code is stored only as a keyed HMAC lookup hash plus an AES-256-GCM
 * envelope (for the customer's explicit reveal); the plaintext is never persisted or logged.
 */
export const giftCards = pgTable(
  'gift_cards',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .unique()
      .references(() => orders.id, { onDelete: 'restrict' }),
    ownerCustomerId: uuid('owner_customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'restrict' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => giftCardProducts.id, { onDelete: 'restrict' }),
    codeHash: varchar('code_hash', { length: 64 }).notNull().unique(),
    codeEncrypted: text('code_encrypted').notNull(),
    codeKeyVersion: integer('code_key_version').notNull(),
    codeLast4: char('code_last4', { length: 4 }).notNull(),
    status: giftCardStatusEnum('status').notNull().default('active'),
    faceValueMinor: bigint('face_value_minor', { mode: 'bigint' }).notNull(),
    balanceMinor: bigint('balance_minor', { mode: 'bigint' }).notNull(),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Opaque share link for the gift unbox experience; never the card code. */
    shareToken: varchar('share_token', { length: 64 }).unique(),
    giftOpenedAt: timestamp('gift_opened_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('chk_gift_cards_face_positive', sql`${table.faceValueMinor} > 0`),
    check(
      'chk_gift_cards_balance_bounds',
      sql`${table.balanceMinor} >= 0 AND ${table.balanceMinor} <= ${table.faceValueMinor}`,
    ),
    index('idx_gift_cards_owner').on(table.ownerCustomerId, table.issuedAt),
    check(
      'chk_gift_cards_fully_used_zero',
      sql`${table.status} <> 'fully_used' OR ${table.balanceMinor} = 0`,
    ),
    check('chk_gift_cards_voided_zero', sql`${table.status}::text <> 'voided' OR ${table.balanceMinor} = 0`),
    unique('uq_gift_cards_id_merchant').on(table.id, table.merchantId),
    index('idx_gift_cards_merchant').on(table.merchantId),
    index('idx_gift_cards_share_token').on(table.shareToken),
  ],
);
