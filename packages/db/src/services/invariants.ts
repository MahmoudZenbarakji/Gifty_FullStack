import { sql } from 'drizzle-orm';
import type { DbExecutor } from './executor';

export interface InvariantFinding {
  readonly check: 'unbalanced_ledger_tx' | 'liability_vs_card_balances' | 'paid_order_without_card' | 'card_without_paid_order';
  readonly detail: string;
}

export interface InvariantReport {
  readonly ok: boolean;
  readonly findings: readonly InvariantFinding[];
}

/**
 * Read-only accounting invariants used by tests and the reconciliation worker:
 *  1. every ledger transaction nets to zero,
 *  2. per merchant/currency, gift-card liability equals the sum of cached card balances,
 *  3. paid orders and issued cards correspond one-to-one.
 */
export async function checkLedgerInvariants(ex: DbExecutor): Promise<InvariantReport> {
  const findings: InvariantFinding[] = [];

  const unbalanced = await ex.execute<{ transaction_id: string; net: string }>(sql`
    SELECT transaction_id, SUM(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END)::text AS net
    FROM ledger_entries GROUP BY transaction_id
    HAVING SUM(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END) <> 0`);
  for (const row of unbalanced.rows) {
    findings.push({ check: 'unbalanced_ledger_tx', detail: `${row.transaction_id} net ${row.net}` });
  }

  const liability = await ex.execute<{ merchant_id: string; currency_code: string; ledger: string; cards: string }>(sql`
    WITH ledger AS (
      SELECT a.merchant_id, a.currency_code,
             SUM(CASE e.direction WHEN 'credit' THEN e.amount_minor ELSE -e.amount_minor END) AS total
      FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id
      WHERE a.code LIKE 'GIFT_CARD_LIABILITY:%'
      GROUP BY a.merchant_id, a.currency_code
    ), cards AS (
      SELECT merchant_id, currency_code, SUM(balance_minor) AS total
      FROM gift_cards GROUP BY merchant_id, currency_code
    )
    SELECT COALESCE(l.merchant_id, c.merchant_id)::text AS merchant_id,
           COALESCE(l.currency_code, c.currency_code)::text AS currency_code,
           COALESCE(l.total, 0)::text AS ledger, COALESCE(c.total, 0)::text AS cards
    FROM ledger l FULL OUTER JOIN cards c
      ON c.merchant_id = l.merchant_id AND c.currency_code = l.currency_code
    WHERE COALESCE(l.total, 0) <> COALESCE(c.total, 0)`);
  for (const row of liability.rows) {
    findings.push({
      check: 'liability_vs_card_balances',
      detail: `merchant ${row.merchant_id} ${row.currency_code}: ledger ${row.ledger} != cards ${row.cards}`,
    });
  }

  const paidNoCard = await ex.execute<{ id: string }>(sql`
    SELECT o.id::text FROM orders o LEFT JOIN gift_cards c ON c.order_id = o.id
    WHERE o.status = 'paid' AND c.id IS NULL`);
  for (const row of paidNoCard.rows) {
    findings.push({ check: 'paid_order_without_card', detail: row.id });
  }

  const cardNoOrder = await ex.execute<{ id: string }>(sql`
    SELECT c.id::text FROM gift_cards c JOIN orders o ON o.id = c.order_id WHERE o.status <> 'paid'`);
  for (const row of cardNoOrder.rows) {
    findings.push({ check: 'card_without_paid_order', detail: row.id });
  }

  return { ok: findings.length === 0, findings };
}
