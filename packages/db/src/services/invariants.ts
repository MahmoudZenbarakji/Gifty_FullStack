import { sql } from 'drizzle-orm';
import type { DbExecutor } from './executor';

export interface InvariantFinding {
  readonly check: 'unbalanced_ledger_tx' | 'liability_vs_card_balances' | 'paid_order_without_card' | 'card_without_paid_order' | 'card_balance_vs_deductions' | 'deduction_vs_ledger';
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
 *  3. paid orders and issued cards correspond one-to-one,
 *  4. face value = remaining balance + recorded deductions for every card,
 *  5. every deduction row matches the debit it posted to the card's liability account.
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

  const drift = await ex.execute<{ id: string; face: string; balance: string; spent: string }>(sql`
    SELECT c.id::text, c.face_value_minor::text AS face, c.balance_minor::text AS balance,
           COALESCE(SUM(d.amount_minor), 0)::text AS spent
    FROM gift_cards c LEFT JOIN card_deductions d ON d.gift_card_id = c.id
    GROUP BY c.id
    HAVING c.face_value_minor <> c.balance_minor + COALESCE(SUM(d.amount_minor), 0)`);
  for (const row of drift.rows) {
    findings.push({
      check: 'card_balance_vs_deductions',
      detail: `card ${row.id}: face ${row.face} != balance ${row.balance} + deductions ${row.spent}`,
    });
  }

  const mismatched = await ex.execute<{ id: string }>(sql`
    SELECT d.id::text
    FROM card_deductions d
    LEFT JOIN ledger_entries e ON e.transaction_id = d.ledger_transaction_id
      AND e.direction = 'debit' AND e.amount_minor = d.amount_minor
    LEFT JOIN ledger_accounts a ON a.id = e.account_id AND a.code LIKE 'GIFT_CARD_LIABILITY:%'
    GROUP BY d.id
    HAVING COUNT(a.id) <> 1`);
  for (const row of mismatched.rows) {
    findings.push({ check: 'deduction_vs_ledger', detail: row.id });
  }

  return { ok: findings.length === 0, findings };
}
