import { createDatabase } from './client';
import { MIGRATIONS_FOLDER, runMigrations } from './migrate-lib';

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to run migrations');
  }

  const { db, pool } = createDatabase(databaseUrl);
  try {
    await runMigrations(db);
    console.log('Migrations applied successfully from', MIGRATIONS_FOLDER);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
