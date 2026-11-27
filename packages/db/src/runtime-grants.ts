import { sql } from 'drizzle-orm';
import type { GiftyDatabase } from './client';

/** Tables that must never be updated or deleted by the application (also trigger-enforced). */
export const APPEND_ONLY_TABLES = [
  'ledger_transactions',
  'ledger_entries',
  'audit_logs',
  'card_deductions',
  'card_balance_corrections',
] as const;

/** Never deleted; pending/proposed rows still move forward through their workflow (approvals, settlements). */
export const NO_DELETE_TABLES = ['approval_requests', 'settlements', 'settlement_items'] as const;

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Idempotent least-privilege grants for the runtime role. Run after every migration (the migration
 * owner role creates new tables, so grants must be refreshed). Defence in depth behind the
 * append-only triggers: even if a trigger were dropped, the runtime role still cannot rewrite
 * ledger or audit history.
 */
export function runtimeGrantStatements(role: string): string[] {
  if (!ROLE_NAME.test(role)) {
    throw new Error(`Invalid runtime role name "${role}"`);
  }
  const ident = `"${role}"`;
  return [
    `GRANT USAGE ON SCHEMA public TO ${ident}`,
    `REVOKE CREATE ON SCHEMA public FROM ${ident}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ident}`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ident}`,
    `REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM ${ident}`,
    ...APPEND_ONLY_TABLES.map((table) => `REVOKE UPDATE, DELETE ON TABLE public.${table} FROM ${ident}`),
    ...NO_DELETE_TABLES.map((table) => `REVOKE DELETE ON TABLE public.${table} FROM ${ident}`),
  ];
}

export async function applyRuntimeGrants(db: GiftyDatabase, role: string): Promise<void> {
  for (const statement of runtimeGrantStatements(role)) {
    await db.execute(sql.raw(statement));
  }
}
