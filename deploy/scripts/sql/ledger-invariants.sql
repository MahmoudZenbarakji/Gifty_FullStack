-- Read-only accounting invariants (mirrors packages/db/src/services/invariants.ts).
-- Returns one row per finding; zero rows means the books are consistent.
SELECT 'unbalanced_ledger_tx' AS check, transaction_id::text AS detail
FROM ledger_entries
GROUP BY transaction_id
HAVING SUM(CASE direction WHEN 'debit' THEN amount_minor ELSE -amount_minor END) <> 0
UNION ALL
SELECT 'liability_vs_card_balances',
       COALESCE(l.merchant_id, c.merchant_id)::text || ' ' || COALESCE(l.currency_code, c.currency_code)::text
FROM (
  SELECT a.merchant_id, a.currency_code,
         SUM(CASE e.direction WHEN 'credit' THEN e.amount_minor ELSE -e.amount_minor END) AS total
  FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id
  WHERE a.code LIKE 'GIFT_CARD_LIABILITY:%'
  GROUP BY a.merchant_id, a.currency_code
) l
FULL OUTER JOIN (
  SELECT merchant_id, currency_code, SUM(balance_minor) AS total FROM gift_cards GROUP BY merchant_id, currency_code
) c ON c.merchant_id = l.merchant_id AND c.currency_code = l.currency_code
WHERE COALESCE(l.total, 0) <> COALESCE(c.total, 0)
UNION ALL
SELECT 'paid_order_without_card', o.id::text
FROM orders o LEFT JOIN gift_cards c ON c.order_id = o.id
WHERE o.status = 'paid' AND c.id IS NULL
UNION ALL
SELECT 'card_without_paid_order', c.id::text
FROM gift_cards c JOIN orders o ON o.id = c.order_id
WHERE NOT (o.status::text = 'paid' OR (o.status::text = 'voided' AND c.status::text = 'voided'))
UNION ALL
SELECT 'void_state_mismatch', x.id FROM (
  SELECT c.id::text AS id FROM gift_cards c JOIN orders o ON o.id = c.order_id
  WHERE (c.status::text = 'voided') <> (o.status::text = 'voided')
  UNION
  SELECT o.id::text FROM partner_payment_codes pc JOIN orders o ON o.id = pc.order_id
  WHERE (pc.status::text = 'voided') <> (o.status::text = 'voided')
) x
UNION ALL
SELECT 'card_balance_vs_deductions', c.id::text
FROM gift_cards c
LEFT JOIN (SELECT gift_card_id, SUM(amount_minor) AS total FROM card_deductions GROUP BY gift_card_id) s
  ON s.gift_card_id = c.id
LEFT JOIN (SELECT gift_card_id, SUM(delta_minor) AS total FROM card_balance_corrections GROUP BY gift_card_id) k
  ON k.gift_card_id = c.id
WHERE c.balance_minor <> c.face_value_minor - COALESCE(s.total, 0) + COALESCE(k.total, 0)
UNION ALL
SELECT 'partner_cash_held_vs_unsettled',
       COALESCE(l.partner_id, o.partner_id)::text || ' ' || COALESCE(l.currency_code, o.currency_code)::text
FROM (
  SELECT a.partner_id, a.currency_code,
         SUM(CASE e.direction WHEN 'debit' THEN e.amount_minor ELSE -e.amount_minor END) AS total
  FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id
  WHERE a.code LIKE 'PARTNER_CASH_HELD:%'
  GROUP BY a.partner_id, a.currency_code
) l
FULL OUTER JOIN (
  SELECT c.redeemed_partner_id AS partner_id, c.currency_code, SUM(c.amount_minor) AS total
  FROM partner_payment_codes c
  WHERE c.status::text = 'paid'
    AND NOT EXISTS (SELECT 1 FROM settlement_items i JOIN settlements st ON st.id = i.settlement_id WHERE i.partner_payment_code_id = c.id AND i.active AND st.status::text IN ('approved', 'settled'))
  GROUP BY c.redeemed_partner_id, c.currency_code
) o ON o.partner_id = l.partner_id AND o.currency_code = l.currency_code
WHERE COALESCE(l.total, 0) <> COALESCE(o.total, 0)
UNION ALL
SELECT 'merchant_payable_vs_unsettled',
       COALESCE(l.merchant_id, o.merchant_id)::text || ' ' || COALESCE(l.currency_code, o.currency_code)::text
FROM (
  SELECT a.merchant_id, a.currency_code,
         SUM(CASE e.direction WHEN 'credit' THEN e.amount_minor ELSE -e.amount_minor END) AS total
  FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id
  WHERE a.code LIKE 'MERCHANT_SETTLEMENT_PAYABLE:%'
  GROUP BY a.merchant_id, a.currency_code
) l
FULL OUTER JOIN (
  SELECT d.merchant_id, d.currency_code, SUM(d.amount_minor) AS total
  FROM card_deductions d
  WHERE NOT EXISTS (SELECT 1 FROM card_balance_corrections k WHERE k.card_deduction_id = d.id)
    AND NOT EXISTS (SELECT 1 FROM settlement_items i JOIN settlements st ON st.id = i.settlement_id WHERE i.card_deduction_id = d.id AND i.active AND st.status::text IN ('approved', 'settled'))
  GROUP BY d.merchant_id, d.currency_code
) o ON o.merchant_id = l.merchant_id AND o.currency_code = l.currency_code
WHERE COALESCE(l.total, 0) <> COALESCE(o.total, 0)
UNION ALL
SELECT 'settlement_items_total', s.id::text
FROM settlements s
LEFT JOIN settlement_items i ON i.settlement_id = s.id
WHERE s.status IN ('proposed', 'approved', 'settled')
GROUP BY s.id, s.gross_minor, s.item_count
HAVING COALESCE(SUM(i.amount_minor) FILTER (WHERE i.active), 0) <> s.gross_minor
    OR COUNT(i.id) FILTER (WHERE i.active) <> s.item_count
UNION ALL
SELECT 'settlement_vs_ledger', s.id::text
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
   OR (s.status = 'settled' AND COALESCE(p.debits, 0) <> s.net_minor);
