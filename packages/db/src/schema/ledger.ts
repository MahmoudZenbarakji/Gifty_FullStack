import { sql } from 'drizzle-orm';
import {
  bigint,
  char,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { authRealmEnum, ledgerAccountTypeEnum, ledgerEntryDirectionEnum } from './enums';
import { merchants, partners } from './tenants';

export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 96 }).notNull().unique(),
    name: varchar('name', { length: 200 }).notNull(),
    accountType: ledgerAccountTypeEnum('account_type').notNull(),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    merchantId: uuid('merchant_id').references(() => merchants.id, { onDelete: 'restrict' }),
    partnerId: uuid('partner_id').references(() => partners.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_ledger_accounts_type').on(table.accountType),
    index('idx_ledger_accounts_merchant_id').on(table.merchantId),
    index('idx_ledger_accounts_partner_id').on(table.partnerId),
  ],
);

/**
 * Append-only ledger header table.
 * PostgreSQL triggers block UPDATE and DELETE; corrections must post new compensating transactions.
 */
export const ledgerTransactions = pgTable(
  'ledger_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    txType: varchar('tx_type', { length: 64 }).notNull(),
    referenceType: varchar('reference_type', { length: 64 }).notNull(),
    referenceId: varchar('reference_id', { length: 128 }).notNull(),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    description: text('description').notNull(),
    reversalOfTxId: uuid('reversal_of_tx_id'),
    createdByActorId: varchar('created_by_actor_id', { length: 128 }).notNull(),
    createdByRealm: authRealmEnum('created_by_realm').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_ledger_transactions_ref').on(table.referenceType, table.referenceId),
    index('idx_ledger_transactions_created_at').on(table.createdAt),
  ],
);

/**
 * Append-only double-entry ledger lines.
 * Every monetary amount is strictly positive integer minor units (BIGINT).
 * PostgreSQL triggers block UPDATE and DELETE at the database level.
 */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => ledgerTransactions.id, { onDelete: 'restrict' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => ledgerAccounts.id, { onDelete: 'restrict' }),
    direction: ledgerEntryDirectionEnum('direction').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currencyCode: char('currency_code', { length: 3 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('chk_ledger_entries_amount_positive', sql`${table.amountMinor} > 0`),
    index('idx_ledger_entries_tx_id').on(table.transactionId),
    index('idx_ledger_entries_account_id').on(table.accountId),
  ],
);
