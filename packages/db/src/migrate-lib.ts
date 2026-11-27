import path from 'node:path';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { GiftyDatabase } from './client';

export const MIGRATIONS_FOLDER = path.resolve(__dirname, '../drizzle');

/**
 * Brings orders and payment codes of Redeems voided before the explicit "voided" state existed
 * (Phase 4) in line with their card. Runs after the migrations commit because a freshly added enum
 * value cannot be used in the transaction that adds it; it is idempotent and a no-op when clean.
 */
export async function backfillVoidedRedeems(db: GiftyDatabase): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      UPDATE partner_payment_codes c
      SET status = 'voided', updated_at = now()
      FROM card_balance_corrections k
      WHERE k.partner_payment_code_id = c.id AND k.kind = 'redeem_void' AND c.status::text = 'paid'
    `);
    await tx.execute(sql`
      UPDATE orders o
      SET status = 'voided', updated_at = now()
      FROM partner_payment_codes c
      JOIN card_balance_corrections k ON k.partner_payment_code_id = c.id AND k.kind = 'redeem_void'
      WHERE c.order_id = o.id AND o.status::text = 'paid'
    `);
  });
}

export async function runMigrations(db: GiftyDatabase): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  await backfillVoidedRedeems(db);
}
