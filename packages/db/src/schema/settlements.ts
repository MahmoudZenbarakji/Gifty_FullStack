import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { settlementKindEnum, settlementStatusEnum } from './enums';
import { users } from './auth';
import { partnerPaymentCodes } from './commerce';
import { cardDeductions } from './deductions';
import { ledgerTransactions } from './ledger';
import { merchants, partners } from './tenants';

/**
 * A settlement batch: one subject (a partner for cash Redeems, or a merchant for deductions), one
 * currency, one closed period. Maker-checker: the proposing admin can never approve (CHECK +
 * application). Approval posts the first ledger transaction (gross out of the clearing account,
 * commission recognised, net due); "settled" records the real-world cash movement and posts the
 * second. A trigger blocks DELETE and any change other than the forward status transitions.
 */
export const settlements = pgTable(
  'settlements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    settlementNumber: varchar('settlement_number', { length: 24 })
      .notNull()
      .unique()
      .default(sql`'ST-' || lpad(nextval('settlement_number_seq')::text, 8, '0')`),
    kind: settlementKindEnum('kind').notNull(),
    partnerId: uuid('partner_id').references(() => partners.id, { onDelete: 'restrict' }),
    merchantId: uuid('merchant_id').references(() => merchants.id, { onDelete: 'restrict' }),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
    status: settlementStatusEnum('status').notNull().default('proposed'),
    itemCount: integer('item_count').notNull(),
    grossMinor: bigint('gross_minor', { mode: 'bigint' }).notNull(),
    commissionBps: integer('commission_bps').notNull(),
    commissionMinor: bigint('commission_minor', { mode: 'bigint' }).notNull(),
    netMinor: bigint('net_minor', { mode: 'bigint' }).notNull(),
    reason: text('reason').notNull(),
    requestedByAdminId: uuid('requested_by_admin_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedByAdminId: uuid('approved_by_admin_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    decidedByAdminId: uuid('decided_by_admin_id').references(() => users.id, { onDelete: 'restrict' }),
    decisionReason: text('decision_reason'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    approvalLedgerTxId: uuid('approval_ledger_tx_id').references(() => ledgerTransactions.id, {
      onDelete: 'restrict',
    }),
    settledByAdminId: uuid('settled_by_admin_id').references(() => users.id, { onDelete: 'restrict' }),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    paymentReference: varchar('payment_reference', { length: 120 }),
    settlementLedgerTxId: uuid('settlement_ledger_tx_id').references(() => ledgerTransactions.id, {
      onDelete: 'restrict',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'chk_settlements_subject',
      sql`(${table.kind} = 'partner_cash' AND ${table.partnerId} IS NOT NULL AND ${table.merchantId} IS NULL)
        OR (${table.kind} = 'merchant_payout' AND ${table.merchantId} IS NOT NULL AND ${table.partnerId} IS NULL)`,
    ),
    check('chk_settlements_period', sql`${table.periodEnd} > ${table.periodStart}`),
    check('chk_settlements_items_positive', sql`${table.itemCount} > 0`),
    check(
      'chk_settlements_amount_math',
      sql`${table.grossMinor} > 0 AND ${table.commissionMinor} >= 0 AND ${table.netMinor} > 0
        AND ${table.grossMinor} = ${table.commissionMinor} + ${table.netMinor}`,
    ),
    check('chk_settlements_commission_bps', sql`${table.commissionBps} BETWEEN 0 AND 9999`),
    check('chk_settlements_reason_present', sql`char_length(btrim(${table.reason})) > 0`),
    check(
      'chk_settlements_no_self_approval',
      sql`${table.approvedByAdminId} IS NULL OR ${table.requestedByAdminId} <> ${table.approvedByAdminId}`,
    ),
    check(
      'chk_settlements_decision_consistency',
      sql`(${table.status} = 'proposed'
          AND ${table.decidedAt} IS NULL AND ${table.decidedByAdminId} IS NULL
          AND ${table.approvedByAdminId} IS NULL AND ${table.approvalLedgerTxId} IS NULL
          AND ${table.settledAt} IS NULL AND ${table.settledByAdminId} IS NULL
          AND ${table.paymentReference} IS NULL AND ${table.settlementLedgerTxId} IS NULL)
        OR (${table.status} = 'approved'
          AND ${table.decidedAt} IS NOT NULL AND ${table.approvedByAdminId} IS NOT NULL
          AND ${table.decidedByAdminId} = ${table.approvedByAdminId}
          AND ${table.approvalLedgerTxId} IS NOT NULL
          AND ${table.settledAt} IS NULL AND ${table.settledByAdminId} IS NULL
          AND ${table.paymentReference} IS NULL AND ${table.settlementLedgerTxId} IS NULL)
        OR (${table.status} = 'settled'
          AND ${table.decidedAt} IS NOT NULL AND ${table.approvedByAdminId} IS NOT NULL
          AND ${table.decidedByAdminId} = ${table.approvedByAdminId}
          AND ${table.approvalLedgerTxId} IS NOT NULL
          AND ${table.settledAt} IS NOT NULL AND ${table.settledByAdminId} IS NOT NULL
          AND ${table.paymentReference} IS NOT NULL AND char_length(btrim(${table.paymentReference})) > 0
          AND ${table.settlementLedgerTxId} IS NOT NULL)
        OR (${table.status} = 'rejected'
          AND ${table.decidedAt} IS NOT NULL AND ${table.decidedByAdminId} IS NOT NULL
          AND ${table.decidedByAdminId} <> ${table.requestedByAdminId}
          AND ${table.approvedByAdminId} IS NULL AND ${table.approvalLedgerTxId} IS NULL
          AND ${table.decisionReason} IS NOT NULL AND char_length(btrim(${table.decisionReason})) > 0
          AND ${table.settledAt} IS NULL AND ${table.settlementLedgerTxId} IS NULL)
        OR (${table.status} = 'cancelled'
          AND ${table.decidedAt} IS NOT NULL AND ${table.decidedByAdminId} = ${table.requestedByAdminId}
          AND ${table.approvedByAdminId} IS NULL AND ${table.approvalLedgerTxId} IS NULL
          AND ${table.settledAt} IS NULL AND ${table.settlementLedgerTxId} IS NULL)`,
    ),
    index('idx_settlements_status').on(table.status),
    index('idx_settlements_partner').on(table.partnerId, table.createdAt),
    index('idx_settlements_merchant').on(table.merchantId, table.createdAt),
    index('idx_settlements_created_at').on(table.createdAt),
  ],
);

/**
 * The exact redeems or deductions a settlement covers. A partial unique index per item kind makes
 * it impossible for the same item to sit in two live settlements; rejecting or cancelling a batch
 * releases its items (active=false) so they can be proposed again. Triggers keep the items
 * consistent with their subject, block deletion, and exclude items that were voided/reversed.
 */
export const settlementItems = pgTable(
  'settlement_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    settlementId: uuid('settlement_id')
      .notNull()
      .references(() => settlements.id, { onDelete: 'restrict' }),
    partnerPaymentCodeId: uuid('partner_payment_code_id').references(() => partnerPaymentCodes.id, {
      onDelete: 'restrict',
    }),
    cardDeductionId: uuid('card_deduction_id').references(() => cardDeductions.id, {
      onDelete: 'restrict',
    }),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    active: boolean('active').notNull().default(true),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'chk_settlement_items_one_target',
      sql`(${table.partnerPaymentCodeId} IS NOT NULL AND ${table.cardDeductionId} IS NULL)
        OR (${table.partnerPaymentCodeId} IS NULL AND ${table.cardDeductionId} IS NOT NULL)`,
    ),
    check('chk_settlement_items_amount_positive', sql`${table.amountMinor} > 0`),
    check(
      'chk_settlement_items_release_consistency',
      sql`(${table.active} AND ${table.releasedAt} IS NULL) OR (NOT ${table.active} AND ${table.releasedAt} IS NOT NULL)`,
    ),
    index('idx_settlement_items_settlement').on(table.settlementId),
    index('idx_settlement_items_payment_code').on(table.partnerPaymentCodeId),
    index('idx_settlement_items_deduction').on(table.cardDeductionId),
    uniqueIndex('uq_settlement_items_active_payment_code')
      .on(table.partnerPaymentCodeId)
      .where(sql`${table.active} AND ${table.partnerPaymentCodeId} IS NOT NULL`),
    uniqueIndex('uq_settlement_items_active_deduction')
      .on(table.cardDeductionId)
      .where(sql`${table.active} AND ${table.cardDeductionId} IS NOT NULL`),
  ],
);
