import crypto from 'node:crypto';
import { Pool } from 'pg';
import { createDatabase, type DatabaseHandle } from './client';
import { runMigrations } from './migrate-lib';
import { applyRuntimeGrants } from './runtime-grants';

export interface TestDatabase extends DatabaseHandle {
  readonly url: string;
  readonly name: string;
  drop(): Promise<void>;
}

export function getAdminDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL (a role allowed to CREATE DATABASE) is required for integration tests. ' +
        'Start PostgreSQL via `docker compose up -d` and copy .env.example to .env.',
    );
  }
  return url;
}

/**
 * Creates an isolated, fully migrated database for one test file so suites can run in parallel
 * without sharing ledger/idempotency state. Requires a role that may CREATE DATABASE.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  const adminUrl = getAdminDatabaseUrl();
  const name = `gifty_test_${crypto.randomBytes(6).toString('hex')}`;

  const admin = new Pool({ connectionString: adminUrl, max: 1 });
  try {
    await admin.query(`CREATE DATABASE ${name}`);
    const role = process.env.GIFTY_TEST_RUNTIME_ROLE;
    if (role) {
      if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) {
        throw new Error('Invalid GIFTY_TEST_RUNTIME_ROLE');
      }
      await admin.query(
        `DO $$ BEGIN CREATE ROLE ${role} LOGIN PASSWORD 'runtime_role_test_only'; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$`,
      );
    }
  } finally {
    await admin.end();
  }

  const target = new URL(adminUrl);
  target.pathname = `/${name}`;
  const url = target.toString();
  const owner = createDatabase(url, { max: 4 });
  await runMigrations(owner.db);

  // Opt-in (GIFTY_TEST_RUNTIME_ROLE): run the suite as the hardened least-privilege runtime role
  // so CI proves the application works without UPDATE/DELETE on append-only tables.
  const runtimeRole = process.env.GIFTY_TEST_RUNTIME_ROLE;
  let handle = createDatabase(url, { max: 20 });
  let appUrl = url;
  if (runtimeRole) {
    await applyRuntimeGrants(owner.db, runtimeRole);
    const appTarget = new URL(url);
    appTarget.username = runtimeRole;
    appTarget.password = 'runtime_role_test_only';
    appUrl = appTarget.toString();
    await handle.pool.end();
    handle = createDatabase(appUrl, { max: 20 });
  }
  await owner.pool.end();

  return {
    ...handle,
    url: appUrl,
    name,
    async drop() {
      await handle.pool.end();
      const cleanup = new Pool({ connectionString: adminUrl, max: 1 });
      try {
        await cleanup.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await cleanup.end();
      }
    },
  };
}
