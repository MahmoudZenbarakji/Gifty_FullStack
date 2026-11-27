import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { approvalStatusEnum } from './enums';
import { users } from './auth';
import { giftCards } from './cards';
import { partnerPaymentCodes } from './commerce';
import { cardDeductions } from './deductions';
import { ledgerTransactions } from './ledger';

/**
 * Maker-checker approval queue.
 * Enforces requester != approver at the database level even in the solo-founder pilot
 * (two distinct company_admin accounts controlled by the founder). A trigger freezes every row
 * once it leaves `pending` and blocks DELETE.
 */
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actionType: varchar('action_type', { length: 64 }).notNull(),
    targetType: varchar('target_type', { length: 64 }).notNull(),
    targetId: varchar('target_id', { length: 128 }).notNull(),
    payloadJson: jsonb('payload_json').notNull(),
    beforeSnapshotJson: jsonb('before_snapshot_json').notNull(),
    afterPreviewJson: jsonb('after_preview_json').notNull(),
    reason: text('reason').notNull(),
    status: approvalStatusEnum('status').notNull().default('pending'),
    requestedByAdminId: uuid('requested_by_admin_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedByAdminId: uuid('approved_by_admin_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    decidedByAdminId: uuid('decided_by_admin_id').references(() => users.id, { onDelete: 'restrict' }),
    decisionReason: text('decision_reason'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    executedLedgerTxId: uuid('executed_ledger_tx_id').references(() => ledgerTransactions.id, {
      onDelete: 'restrict',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'chk_approval_requests_no_self_approval',
      sql`${table.approvedByAdminId} IS NULL OR ${table.requestedByAdminId} <> ${table.approvedByAdminId}`,
    ),
    check('chk_approval_requests_reason_present', sql`char_length(btrim(${table.reason})) > 0`),
    index('idx_approval_requests_status').on(table.status),
    index('idx_approval_requests_requester').on(table.requestedByAdminId),
    index('idx_approval_requests_created_at').on(table.createdAt),
    index('idx_approval_requests_target').on(table.targetType, table.targetId),
    uniqueIndex('uq_approval_requests_pending_target')
      .on(table.actionType, table.targetType, table.targetId)
      .where(sql`${table.status} = 'pending'`),
  ],
);

/**
 * Append-only record of every approved card correction: one row per approval, one compensating
 * ledger transaction per row. Reconciliation proves
 * `balance = face - deductions + SUM(delta)` for every card.
 */
export const cardBalanceCorrections = pgTable(
  'card_balance_corrections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    approvalRequestId: uuid('approval_request_id')
      .notNull()
      .unique()
      .references(() => approvalRequests.id, { onDelete: 'restrict' }),
    kind: varchar('kind', { length: 32 }).notNull(),
    giftCardId: uuid('gift_card_id').notNull(),
    merchantId: uuid('merchant_id').notNull(),
    deltaMinor: bigint('delta_minor', { mode: 'bigint' }).notNull(),
    balanceBeforeMinor: bigint('balance_before_minor', { mode: 'bigint' }).notNull(),
    balanceAfterMinor: bigint('balance_after_minor', { mode: 'bigint' }).notNull(),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    cardDeductionId: uuid('card_deduction_id')
      .unique()
      .references(() => cardDeductions.id, { onDelete: 'restrict' }),
    partnerPaymentCodeId: uuid('partner_payment_code_id')
      .unique()
      .references(() => partnerPaymentCodes.id, { onDelete: 'restrict' }),
    ledgerTransactionId: uuid('ledger_transaction_id')
      .notNull()
      .unique()
      .references(() => ledgerTransactions.id, { onDelete: 'restrict' }),
    requestedByAdminId: uuid('requested_by_admin_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    approvedByAdminId: uuid('approved_by_admin_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: 'card_balance_corrections_card_merchant_fk',
      columns: [table.giftCardId, table.merchantId],
      foreignColumns: [giftCards.id, giftCards.merchantId],
    }).onDelete('restrict'),
    check('chk_card_balance_corrections_delta_nonzero', sql`${table.deltaMinor} <> 0`),
    check(
      'chk_card_balance_corrections_balance_math',
      sql`${table.balanceBeforeMinor} + ${table.deltaMinor} = ${table.balanceAfterMinor} AND ${table.balanceAfterMinor} >= 0`,
    ),
    check(
      'chk_card_balance_corrections_two_admins',
      sql`${table.requestedByAdminId} <> ${table.approvedByAdminId}`,
    ),
    index('idx_card_balance_corrections_card').on(table.giftCardId, table.createdAt),
  ],
);
