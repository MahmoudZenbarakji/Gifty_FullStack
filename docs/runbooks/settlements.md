# Runbook: settlements (partner cash and merchant payouts)

Settlements are proposed by one admin, approved by a second admin, and then confirmed once the cash has moved. See `docs/ARCHITECTURE.md` section 9 for the model.

## Routine cycle (weekly or as agreed with the partner/merchant)
1. Admin A: **Settlements -> New settlement**. Pick the partner (or merchant) and the period (Damascus days, end date inclusive, not in the future). Check the item count, net amount and ledger lines in the preview.
2. Admin A sends it for approval with a reason. Admin A cannot approve it; Admin A can withdraw it.
3. Admin B (a different account): open the settlement, compare with the partner/merchant report, then approve. Approval posts the ledger entries and the partner/merchant now sees it as *Approved*.
4. Collect or send the cash. Finance (or super admin) then enters the bank/receipt reference under **Confirm cash settled**. This posts the final ledger entries.
5. Export items CSV from the settlement page for the paper trail.

## Corrections and rejections
- Wrong proposal: requester **Withdraw**, or checker **Reject** with a reason. Items are released at once.
- A Redeem void or deduction reversal on an item that is in a *proposed* or *approved* settlement is refused (`ITEM_IN_SETTLEMENT`). Reject or withdraw the settlement, correct the card, then propose again. Corrections after *settled* are not supported in this phase: handle them as a manual adjustment between the parties and note it in the audit reason.

## Checks
- Run `deploy/scripts/sql/ledger-invariants.sql` (must return no rows) after each settlement day. New rows to watch: `partner_cash_held_vs_unsettled`, `merchant_payable_vs_unsettled`, `settlement_items_total`, `settlement_vs_ledger`, `void_state_mismatch`.
- `GET /admin/reports/settlements` (Settlements -> report) shows per subject: volume, voided, unsettled, pending and settled amounts and the ledger balance. The ledger balance of `PARTNER_CASH_HELD` / `MERCHANT_SETTLEMENT_PAYABLE` equals the unsettled amount plus items in *proposed* (not yet approved) settlements, for all time; approved and settled items have already left that balance.

## Deploying this phase
`pnpm db:migrate` (or the `migrate` job) applies migration 0004 and then runs the idempotent void backfill. Set commission rates on existing partners and merchants before the first settlement:

```
UPDATE partners SET commission_bps = 200 WHERE slug = '<partner>';
UPDATE merchants SET commission_bps = 500 WHERE slug = '<merchant>';
```

Run these as the migrator role. Rates apply to settlements proposed afterwards; proposed settlements keep the rate they were created with.
