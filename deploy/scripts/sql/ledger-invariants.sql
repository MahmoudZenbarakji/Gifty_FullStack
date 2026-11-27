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
WHERE o.status <> 'paid'
UNION ALL
SELECT 'card_balance_vs_deductions', c.id::text
FROM gift_cards c
LEFT JOIN (SELECT gift_card_id, SUM(amount_minor) AS total FROM card_deductions GROUP BY gift_card_id) s
  ON s.gift_card_id = c.id
LEFT JOIN (SELECT gift_card_id, SUM(delta_minor) AS total FROM card_balance_corrections GROUP BY gift_card_id) k
  ON k.gift_card_id = c.id
WHERE c.balance_minor <> c.face_value_minor - COALESCE(s.total, 0) + COALESCE(k.total, 0);
