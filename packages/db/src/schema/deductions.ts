import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  foreignKey,
  index,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { giftCards } from './cards';
import { ledgerTransactions } from './ledger';
import { merchantBranches } from './tenants';

/**
 * Append-only record of every merchant deduction. Composite foreign keys make the database itself
 * refuse a deduction whose card or branch belongs to a different merchant; a trigger blocks
 * UPDATE/DELETE. The balance math is also checked at the row level.
 */
export const cardDeductions = pgTable(
  'card_deductions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    receiptNumber: varchar('receipt_number', { length: 24 })
      .notNull()
      .unique()
      .default(sql`'GR-' || lpad(nextval('deduction_receipt_seq')::text, 8, '0')`),
    giftCardId: uuid('gift_card_id').notNull(),
    merchantId: uuid('merchant_id')
      .notNull(),
    branchId: uuid('branch_id').notNull(),
    deductedByUserId: uuid('deducted_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    balanceBeforeMinor: bigint('balance_before_minor', { mode: 'bigint' }).notNull(),
    balanceAfterMinor: bigint('balance_after_minor', { mode: 'bigint' }).notNull(),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    spentAt: timestamp('spent_at', { withTimezone: true }).defaultNow().notNull(),
    reference: varchar('reference', { length: 120 }),
    ledgerTransactionId: uuid('ledger_transaction_id')
      .notNull()
      .unique()
      .references(() => ledgerTransactions.id, { onDelete: 'restrict' }),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'card_deductions_card_merchant_fk',
      columns: [table.giftCardId, table.merchantId],
      foreignColumns: [giftCards.id, giftCards.merchantId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'card_deductions_branch_merchant_fk',
      columns: [table.branchId, table.merchantId],
      foreignColumns: [merchantBranches.id, merchantBranches.merchantId],
    }).onDelete('restrict'),
    check('chk_card_deductions_amount_positive', sql`${table.amountMinor} > 0`),
    check(
      'chk_card_deductions_balance_math',
      sql`${table.balanceBeforeMinor} - ${table.amountMinor} = ${table.balanceAfterMinor} AND ${table.balanceAfterMinor} >= 0`,
    ),
    index('idx_card_deductions_card').on(table.giftCardId, table.createdAt),
    index('idx_card_deductions_merchant_branch').on(table.merchantId, table.branchId, table.createdAt),
  ],
);
