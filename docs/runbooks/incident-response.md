# Incident response

Solo-founder checklist. Keep calm, preserve evidence, contain first, then fix.

## 1. Triage (5 minutes)

```bash
deploy/scripts/deploy.sh status
deploy/scripts/deploy.sh smoke
deploy/scripts/deploy.sh logs api worker nginx     # Ctrl-C to stop
df -h; free -m
```

Grafana (SSH tunnel to `127.0.0.1:3030`) dashboard "GIFTY overview" shows availability, 5xx rate, latency, queue backlog,
outbox dead letters and ledger reconciliation. Logs are JSON; every request has `x-correlation-id`, which ties nginx,
BFF and API log lines together (`docker compose logs api | grep <id>`).

## 2. Common situations

| Symptom | First action |
| --- | --- |
| Site down, containers healthy | `docker compose ... logs nginx`; check certificate expiry and DNS |
| 502 from nginx | `deploy.sh status`; restart the failing app: `docker compose ... restart <service>` |
| API `/health/ready` fails | Postgres or Redis is down: check `logs postgres redis`, disk space |
| Disk full | Prune old backups/logs; `docker system prune` (not volumes!); then investigate growth |
| Orders stuck unpaid/undelivered | Worker down or outbox backlog: `logs worker`; see `GiftyOutboxBacklog` alert |
| `GiftyLedgerInvariantViolation` alert | Stop, see [ledger-invariant-violation.md](./ledger-invariant-violation.md) |
| Login lockouts or OTP complaints | Rate limits (see security.md); clear one counter with `redis-cli DEL gifty:rl:<key>` (never `FLUSHDB`: it also deletes the job queues) |
| Suspected account or admin compromise | Section 3 |
| Bad deploy | `deploy.sh rollback <previous-version>`; if a migration is at fault, restore the pre-deploy backup |

## 3. Suspected compromise

1. Contain: block the attacker's IP in nginx or the firewall; if unsure, take the site offline
   (`docker compose ... stop nginx`). Cash redemption at partners should be paused by telling partners directly.
2. Preserve: copy `docker compose logs --no-color > /root/incident-<date>.log` and the newest backup before changing anything.
3. Rotate: follow [secret-rotation.md](./secret-rotation.md). Session secret rotation signs everyone out.
4. Review: audit log (admin dashboard), `provision-cli:*` entries, recent maker-checker approvals, ledger activity.
5. Communicate with affected merchants and partners, then write down what happened and what changed.

## 4. After every incident

Add a line to your own incident log: what, when, impact, root cause, fix, and the alert or check that would have caught it earlier.
