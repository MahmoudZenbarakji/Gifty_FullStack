# Backup and restore

All commands run on the server from `/opt/gifty`. Scripts read `deploy/.env.production` and
`/etc/gifty/backup.pass` (lose the passphrase and encrypted backups are unreadable; keep an offline copy).

## What is backed up

- Postgres: `deploy/scripts/backup-postgres.sh` writes `$BACKUP_DIR/daily/gifty-<timestamp>.dump.enc` (`pg_dump -Fc`,
  AES-256, with a `.sha256`). It keeps 14 daily and 12 monthly copies and can rsync off-host (`BACKUP_REMOTE`).
  It validates every dump with `pg_restore --list` before keeping it, and writes a metric Prometheus alerts on if backups
  go stale or fail.
- Redis: AOF is on. `deploy/scripts/backup-redis.sh` keeps an encrypted RDB copy. Redis is not the source of truth.
- Not backed up by the scripts: `.env.production` (secrets), certificates, `/etc/gifty/backup.pass`. Keep these in a password
  manager and a sealed offline copy.

## Take a backup now

```bash
deploy/scripts/backup-postgres.sh
ls -lh /var/backups/gifty/daily | tail
```

Always take one before deploying a migration.

## Check that backups are restorable (weekly, cron)

```bash
deploy/scripts/verify-restore.sh
```

Restores the newest backup into scratch database `gifty_restore_check`, runs
`deploy/scripts/sql/ledger-invariants.sql` (must return no rows) and drops it. Live data is untouched.

## Restore into a scratch database (safe; to inspect data)

```bash
deploy/scripts/restore-postgres.sh /var/backups/gifty/daily/gifty-<ts>.dump.enc --into gifty_scratch
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production exec postgres psql -U gifty_migrator -d gifty_scratch
```

## Disaster recovery: replace the live database

1. Decide the restore point (newest backup, or one before a bad change). Understand that everything after it is lost.
2. Take a backup of the current state anyway if the database still starts (`backup-postgres.sh`).
3. `deploy/scripts/restore-postgres.sh <file> --replace-live` (asks you to type a confirmation). It stops the application,
   drops and recreates `gifty`, restores, re-applies the least-privilege grants through the migrate job and starts the
   application.
4. Run `deploy/scripts/deploy.sh smoke` and the ledger invariant query (see [ledger-invariant-violation.md](./ledger-invariant-violation.md)).
5. Orders paid after the restore point are gone from the database; reconcile against partner cash receipts and tell affected customers.

New server from scratch: install Docker, clone the repo, restore `.env.production`, certificates and the passphrase, import
images, `deploy.sh preflight`, `deploy.sh up` (creates an empty database), then `restore-postgres.sh <file> --replace-live`.

## Recovery targets (single host)

RPO is up to 24 hours with daily backups (lower if you add a second cron run). RTO is roughly the time to provision a host,
load images and restore: plan on 1 to 2 hours. If that is not acceptable once real money is flowing, add continuous WAL
archiving (pgBackRest or wal-g) to a second location.
