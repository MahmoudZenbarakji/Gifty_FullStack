#!/usr/bin/env bash
# Encrypted logical backup of the GIFTY Postgres database. Cron-friendly (silent on success).
#
#   0 2 * * *  /opt/gifty/deploy/scripts/backup-postgres.sh >>/var/log/gifty-backup.log 2>&1
#
# Environment (all optional, see lib.sh): BACKUP_DIR, BACKUP_PASSPHRASE_FILE, RETAIN_DAILY (14),
# RETAIN_MONTHLY (12), BACKUP_REMOTE (rsync destination for off-host copies), ALERT_WEBHOOK_URL.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
require_cmd docker
require_cmd openssl
load_env

RETAIN_DAILY="${RETAIN_DAILY:-14}"
RETAIN_MONTHLY="${RETAIN_MONTHLY:-12}"
DB="${POSTGRES_DB:-gifty}"

umask 077
mkdir -p "$BACKUP_DIR/daily" "$BACKUP_DIR/monthly"
exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || die "Another backup is running"

on_error() {
  local code=$?
  rm -f "${partial:-}"
  log "Backup FAILED (exit $code)"
  alert "Postgres backup FAILED on $(hostname) (exit $code)"
  write_metric_file gifty_backup "gifty_backup_last_run_success 0
gifty_backup_last_run_timestamp_seconds $(date +%s)"
  exit "$code"
}
trap on_error ERR

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
ext="dump"
[ -f "$BACKUP_PASSPHRASE_FILE" ] && ext="dump.enc"
final="$BACKUP_DIR/daily/gifty-$stamp.$ext"
partial="$final.partial"

log "Dumping $DB to $final"
compose exec -T postgres pg_dump --username gifty_migrator --dbname "$DB" --format=custom --no-acl --compress=6 \
  | encrypt_stream >"$partial"

[ -s "$partial" ] || die "Backup file is empty"

log "Verifying archive structure"
decrypt_stream "$partial" | compose exec -T postgres pg_restore --list >/dev/null
mv "$partial" "$final"
( cd "$BACKUP_DIR/daily" && sha256sum "$(basename "$final")" >"$(basename "$final").sha256" )

# Keep the first backup of each month for longer retention.
month="$(date -u +%Y%m)"
if ! ls "$BACKUP_DIR/monthly/gifty-$month"* >/dev/null 2>&1; then
  cp "$final" "$BACKUP_DIR/monthly/"
  cp "$final.sha256" "$BACKUP_DIR/monthly/"
fi

prune() { # prune <dir> <keep>
  ls -1t "$1"/gifty-*."$ext" 2>/dev/null | tail -n +"$(($2 + 1))" | while read -r old; do
    rm -f "$old" "$old.sha256"
  done
}
prune "$BACKUP_DIR/daily" "$RETAIN_DAILY"
prune "$BACKUP_DIR/monthly" "$RETAIN_MONTHLY"

if [ -n "${BACKUP_REMOTE:-}" ]; then
  require_cmd rsync
  log "Copying to $BACKUP_REMOTE"
  rsync -a --delete "$BACKUP_DIR/" "$BACKUP_REMOTE"
fi

size="$(stat -c %s "$final")"
write_metric_file gifty_backup "gifty_backup_last_run_success 1
gifty_backup_last_run_timestamp_seconds $(date +%s)
gifty_backup_last_success_timestamp_seconds $(date +%s)
gifty_backup_last_size_bytes $size"
log "Backup OK: $final ($size bytes)"
