import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema';

export type GiftyDatabase = NodePgDatabase<typeof schema>;

export interface DatabaseHandle {
  readonly pool: Pool;
  readonly db: GiftyDatabase;
}

export function createDatabase(connectionString: string, poolOverrides?: PoolConfig): DatabaseHandle {
  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ...poolOverrides,
  });

  const db = drizzle(pool, { schema });
  return { pool, db };
}

export async function checkDatabaseHealth(pool: Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
