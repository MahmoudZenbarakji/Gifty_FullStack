import crypto from 'node:crypto';
import { Pool } from 'pg';
import { createDatabase, type DatabaseHandle } from './client';
import { runMigrations } from './migrate-lib';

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
  } finally {
    await admin.end();
  }

  const target = new URL(adminUrl);
  target.pathname = `/${name}`;
  const url = target.toString();
  const handle = createDatabase(url, { max: 20 });
  await runMigrations(handle.db);

  return {
    ...handle,
    url,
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
