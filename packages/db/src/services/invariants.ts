import { sql } from 'drizzle-orm';
import type { DbExecutor } from './executor';

export interface InvariantFinding {
  readonly check:
    | 'unbalanced_ledger_tx'
    | 'liability_vs_card_balances'
    | 'paid_order_without_card'
    | 'card_without_paid_order'
    | 'card_balance_vs_deductions'
    | 'deduction_vs_ledger'
    | 'correction_vs_ledger'
    | 'void_state_mismatch'
    | 'partner_cash_held_vs_unsettled'
    | 'merchant_payable_vs_unsettled'
    | 'settlement_items_total'
    | 'settlement_vs_ledger';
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
 *  4. remaining balance = face value - deductions + approved corrections for every card,
 *  5. every deduction row matches the debit it posted to the card's liability account,
 *  6. every approved correction matches the liability movement its compensating entry posted,
 *  7. a voided card and its order are voided together (and only then),
 *  8. per partner, cash held on the ledger equals the paid Redeems not yet in a live settlement,
 *  9. per merchant, the settlement payable equals the live deductions not yet in a live settlement,
 * 10. each settlement's items add up to its gross and its posted entries match its amounts.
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
    SELECT c.id::text FROM gift_cards c JOIN orders o ON o.id = c.order_id
    WHERE NOT (o.status::text = 'paid' OR (o.status::text = 'voided' AND c.status::text = 'voided'))`);
  for (const row of cardNoOrder.rows) {
    findings.push({ check: 'card_without_paid_order', detail: row.id });
  }

  const voidMismatch = await ex.execute<{ id: string }>(sql`
    SELECT c.id::text FROM gift_cards c JOIN orders o ON o.id = c.order_id
    WHERE (c.status::text = 'voided') <> (o.status::text = 'voided')
    UNION
    SELECT o.id::text FROM partner_payment_codes pc JOIN orders o ON o.id = pc.order_id
    WHERE (pc.status::text = 'voided') <> (o.status::text = 'voided')`);
  for (const row of voidMismatch.rows) {
    findings.push({ check: 'void_state_mismatch', detail: row.id });
  }

  const drift = await ex.execute<{ id: string; face: string; balance: string; spent: string; corrected: string }>(sql`
    WITH spent AS (
      SELECT gift_card_id, SUM(amount_minor) AS total FROM card_deductions GROUP BY gift_card_id
    ), corrected AS (
      SELECT gift_card_id, SUM(delta_minor) AS total FROM card_balance_corrections GROUP BY gift_card_id
    )
    SELECT c.id::text, c.face_value_minor::text AS face, c.balance_minor::text AS balance,
           COALESCE(s.total, 0)::text AS spent, COALESCE(k.total, 0)::text AS corrected
    FROM gift_cards c
    LEFT JOIN spent s ON s.gift_card_id = c.id
    LEFT JOIN corrected k ON k.gift_card_id = c.id
    WHERE c.balance_minor <> c.face_value_minor - COALESCE(s.total, 0) + COALESCE(k.total, 0)`);
  for (const row of drift.rows) {
    findings.push({
      check: 'card_balance_vs_deductions',
      detail: `card ${row.id}: balance ${row.balance} != face ${row.face} - deductions ${row.spent} + corrections ${row.corrected}`,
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

  const unmatchedCorrections = await ex.execute<{ id: string }>(sql`
    SELECT k.id::text
    FROM card_balance_corrections k
    LEFT JOIN ledger_entries e ON e.transaction_id = k.ledger_transaction_id
      AND e.amount_minor = ABS(k.delta_minor)
      AND e.direction = (CASE WHEN k.delta_minor > 0 THEN 'credit' ELSE 'debit' END)::ledger_entry_direction
    LEFT JOIN ledger_accounts a ON a.id = e.account_id
      AND a.code LIKE 'GIFT_CARD_LIABILITY:%' AND a.merchant_id = k.merchant_id
    GROUP BY k.id
    HAVING COUNT(a.id) <> 1`);
  for (const row of unmatchedCorrections.rows) {
    findings.push({ check: 'correction_vs_ledger', detail: row.id });
  }

  const partnerCash = await ex.execute<{ partner_id: string; currency_code: string; ledger: string; open: string }>(sql`
    WITH ledger AS (
      SELECT a.partner_id, a.currency_code,
             SUM(CASE e.direction WHEN 'debit' THEN e.amount_minor ELSE -e.amount_minor END) AS total
      FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id
      WHERE a.code LIKE 'PARTNER_CASH_HELD:%'
      GROUP BY a.partner_id, a.currency_code
    ), open AS (
      SELECT c.redeemed_partner_id AS partner_id, c.currency_code, SUM(c.amount_minor) AS total
      FROM partner_payment_codes c
      WHERE c.status::text = 'paid'
        AND NOT EXISTS (SELECT 1 FROM settlement_items i JOIN settlements st ON st.id = i.settlement_id WHERE i.partner_payment_code_id = c.id AND i.active AND st.status::text IN ('approved', 'settled'))
      GROUP BY c.redeemed_partner_id, c.currency_code
    )
    SELECT COALESCE(l.partner_id, o.partner_id)::text AS partner_id,
           COALESCE(l.currency_code, o.currency_code)::text AS currency_code,
           COALESCE(l.total, 0)::text AS ledger, COALESCE(o.total, 0)::text AS open
    FROM ledger l FULL OUTER JOIN open o ON o.partner_id = l.partner_id AND o.currency_code = l.currency_code
    WHERE COALESCE(l.total, 0) <> COALESCE(o.total, 0)`);
  for (const row of partnerCash.rows) {
    findings.push({
      check: 'partner_cash_held_vs_unsettled',
      detail: `partner ${row.partner_id} ${row.currency_code}: ledger ${row.ledger} != unsettled redeems ${row.open}`,
    });
  }

  const merchantPayable = await ex.execute<{ merchant_id: string; currency_code: string; ledger: string; open: string }>(sql`
    WITH ledger AS (
      SELECT a.merchant_id, a.currency_code,
             SUM(CASE e.direction WHEN 'credit' THEN e.amount_minor ELSE -e.amount_minor END) AS total
      FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id
      WHERE a.code LIKE 'MERCHANT_SETTLEMENT_PAYABLE:%'
      GROUP BY a.merchant_id, a.currency_code
    ), open AS (
      SELECT d.merchant_id, d.currency_code, SUM(d.amount_minor) AS total
      FROM card_deductions d
      WHERE NOT EXISTS (SELECT 1 FROM card_balance_corrections k WHERE k.card_deduction_id = d.id)
        AND NOT EXISTS (SELECT 1 FROM settlement_items i JOIN settlements st ON st.id = i.settlement_id WHERE i.card_deduction_id = d.id AND i.active AND st.status::text IN ('approved', 'settled'))
      GROUP BY d.merchant_id, d.currency_code
    )
    SELECT COALESCE(l.merchant_id, o.merchant_id)::text AS merchant_id,
           COALESCE(l.currency_code, o.currency_code)::text AS currency_code,
           COALESCE(l.total, 0)::text AS ledger, COALESCE(o.total, 0)::text AS open
    FROM ledger l FULL OUTER JOIN open o ON o.merchant_id = l.merchant_id AND o.currency_code = l.currency_code
    WHERE COALESCE(l.total, 0) <> COALESCE(o.total, 0)`);
  for (const row of merchantPayable.rows) {
    findings.push({
      check: 'merchant_payable_vs_unsettled',
      detail: `merchant ${row.merchant_id} ${row.currency_code}: ledger ${row.ledger} != unsettled deductions ${row.open}`,
    });
  }

  const itemTotals = await ex.execute<{ id: string }>(sql`
    SELECT s.id::text
    FROM settlements s
    LEFT JOIN settlement_items i ON i.settlement_id = s.id
    WHERE s.status IN ('proposed', 'approved', 'settled')
    GROUP BY s.id, s.gross_minor, s.item_count
    HAVING COALESCE(SUM(i.amount_minor) FILTER (WHERE i.active), 0) <> s.gross_minor
        OR COUNT(i.id) FILTER (WHERE i.active) <> s.item_count`);
  for (const row of itemTotals.rows) {
    findings.push({ check: 'settlement_items_total', detail: row.id });
  }

  const settlementLedger = await ex.execute<{ id: string }>(sql`
    SELECT s.id::text
    FROM settlements s
    LEFT JOIN (
      SELECT transaction_id, SUM(amount_minor) FILTER (WHERE direction = 'debit') AS debits
      FROM ledger_entries GROUP BY transaction_id
    ) a ON a.transaction_id = s.approval_ledger_tx_id
    LEFT JOIN (
      SELECT transaction_id, SUM(amount_minor) FILTER (WHERE direction = 'debit') AS debits
      FROM ledger_entries GROUP BY transaction_id
    ) p ON p.transaction_id = s.settlement_ledger_tx_id
    WHERE (s.status IN ('approved', 'settled') AND COALESCE(a.debits, 0) <> s.gross_minor)
       OR (s.status = 'settled' AND COALESCE(p.debits, 0) <> s.net_minor)`);
  for (const row of settlementLedger.rows) {
    findings.push({ check: 'settlement_vs_ledger', detail: row.id });
  }

  return { ok: findings.length === 0, findings };
}
