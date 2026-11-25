import {
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { authRealmEnum, idempotencyStatusEnum } from './enums';

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorRealm: authRealmEnum('actor_realm').notNull(),
    actorId: varchar('actor_id', { length: 128 }).notNull(),
    endpoint: varchar('endpoint', { length: 160 }).notNull(),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    requestHash: varchar('request_hash', { length: 128 }).notNull(),
    status: idempotencyStatusEnum('status').notNull().default('in_progress'),
    responseStatus: integer('response_status'),
    responseBodyJson: jsonb('response_body_json'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_idempotency_scope_key').on(
      table.actorRealm,
      table.actorId,
      table.endpoint,
      table.idempotencyKey,
    ),
    index('idx_idempotency_expires_at').on(table.expiresAt),
  ],
);
