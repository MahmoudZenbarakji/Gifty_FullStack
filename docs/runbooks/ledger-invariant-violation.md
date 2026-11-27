# Ledger invariant violation

Triggered by the `GiftyLedgerInvariantViolation` alert, a failed `verify-restore.sh`, or a manual check. Treat any finding as a
severity-1 incident: money records disagree.

## Check

```bash
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production exec -T postgres \
  psql -U gifty_migrator -d gifty -f - < deploy/scripts/sql/ledger-invariants.sql
```

The query must return zero rows. Each row names the violated invariant (`unbalanced_ledger_tx`, `liability_vs_card_balances`,
`paid_order_without_card`, `card_without_paid_order`, `card_balance_vs_deductions`) and the affected ids.

## Respond

1. Do not run ad-hoc `UPDATE` or `DELETE` statements. The ledger and audit tables are append-only for the runtime role, and
   fixing money by editing rows destroys the evidence.
2. Pause the affected flow if it is still producing bad rows (stop the worker: `docker compose ... stop worker`).
3. Take a backup immediately (`backup-postgres.sh`) so the state is preserved.
4. Identify the first bad row (timestamps, correlation id in the audit log, deployment history) and the root cause.
5. Correct through the product: a maker-checker correction (admin dashboard, two admins) posts compensating ledger lines and
   an audit trail. If the cause is a bug, fix and deploy first, then correct the data.
6. Re-run the check until it returns zero rows, then restart the worker and confirm the alert resolves.
7. If the violation appears only in a restored copy, the backup is suspect: verify an older backup, and investigate the live database.
