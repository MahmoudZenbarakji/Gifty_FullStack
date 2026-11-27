import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { authRealmEnum, roleEnum, userStatusEnum } from './enums';
import { merchantBranches, merchants, partners, partnerShops } from './tenants';

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    realm: authRealmEnum('realm').notNull(),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 32 }),
    displayName: varchar('display_name', { length: 160 }),
    passwordHash: text('password_hash'),
    totpEnabled: boolean('totp_enabled').notNull().default(false),
    totpSecretEncrypted: text('totp_secret_encrypted'),
    preferredLocale: varchar('preferred_locale', { length: 8 }).notNull().default('ar'),
    status: userStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_users_realm_email').on(table.realm, table.email),
    uniqueIndex('uq_users_realm_phone').on(table.realm, table.phone),
    index('idx_users_realm_status').on(table.realm, table.status),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    realm: authRealmEnum('realm').notNull(),
    role: roleEnum('role').notNull(),
    merchantId: uuid('merchant_id').references(() => merchants.id, { onDelete: 'restrict' }),
    branchId: uuid('branch_id').references(() => merchantBranches.id, { onDelete: 'restrict' }),
    partnerId: uuid('partner_id').references(() => partners.id, { onDelete: 'restrict' }),
    shopId: uuid('shop_id').references(() => partnerShops.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_user_roles_user_id').on(table.userId),
    index('idx_user_roles_merchant_id').on(table.merchantId),
    index('idx_user_roles_partner_id').on(table.partnerId),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    realm: authRealmEnum('realm').notNull(),
    tokenHash: varchar('token_hash', { length: 128 }).notNull().unique(),
    totpVerified: boolean('totp_verified').notNull().default(false),
    ipAddress: varchar('ip_address', { length: 64 }),
    userAgent: text('user_agent'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_sessions_user_id').on(table.userId),
    index('idx_sessions_expires_at').on(table.expiresAt),
  ],
);
