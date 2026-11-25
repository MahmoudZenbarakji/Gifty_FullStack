import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { approvalStatusEnum } from './enums';
import { users } from './auth';

/**
 * Maker-checker approval queue.
 * Enforces requester != approver at the database level even in the solo-founder pilot
 * (two distinct company_admin accounts controlled by the founder).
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
    decisionReason: text('decision_reason'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'chk_approval_requests_no_self_approval',
      sql`${table.approvedByAdminId} IS NULL OR ${table.requestedByAdminId} <> ${table.approvedByAdminId}`,
    ),
    index('idx_approval_requests_status').on(table.status),
    index('idx_approval_requests_requester').on(table.requestedByAdminId),
  ],
);
