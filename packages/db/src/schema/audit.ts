import { index, jsonb, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { auditOutcomeEnum, authRealmEnum } from './enums';

/**
 * Append-only audit log table.
 * PostgreSQL triggers block UPDATE and DELETE at the database level.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    correlationId: varchar('correlation_id', { length: 128 }).notNull(),
    actorId: varchar('actor_id', { length: 128 }).notNull(),
    actorRealm: authRealmEnum('actor_realm').notNull(),
    actorRole: varchar('actor_role', { length: 64 }).notNull(),
    tenantType: varchar('tenant_type', { length: 32 }),
    tenantId: uuid('tenant_id'),
    branchOrShopId: uuid('branch_or_shop_id'),
    action: varchar('action', { length: 128 }).notNull(),
    targetType: varchar('target_type', { length: 64 }),
    targetId: varchar('target_id', { length: 128 }),
    outcome: auditOutcomeEnum('outcome').notNull(),
    ipAddress: varchar('ip_address', { length: 64 }),
    userAgent: text('user_agent'),
    metadataJson: jsonb('metadata_json').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_logs_created_at').on(table.createdAt),
    index('idx_audit_logs_actor').on(table.actorRealm, table.actorId),
    index('idx_audit_logs_action').on(table.action),
    index('idx_audit_logs_correlation_id').on(table.correlationId),
  ],
);
