import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { GiftyDatabase } from './client';

export const MIGRATIONS_FOLDER = path.resolve(__dirname, '../drizzle');

export async function runMigrations(db: GiftyDatabase): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}
