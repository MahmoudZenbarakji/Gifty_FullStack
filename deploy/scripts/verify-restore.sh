#!/usr/bin/env bash
# Proves the newest backup is restorable AND that the restored books are consistent. Run weekly:
#
#   30 3 * * 0  /opt/gifty/deploy/scripts/verify-restore.sh >>/var/log/gifty-backup.log 2>&1
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
load_env

scratch="gifty_restore_check"
latest="$(find "$BACKUP_DIR/daily" -maxdepth 1 -type f \( -name 'gifty-*.dump' -o -name 'gifty-*.dump.enc' \) -printf '%T@ %p\n' 2>/dev/null | sort -rn | head -n 1 | cut -d' ' -f2- || true)"
[ -n "$latest" ] || { alert "Restore verification: no backups found in $BACKUP_DIR/daily"; die "No backups found"; }

fail() { alert "Restore verification FAILED for $latest: $1"; write_metric_file gifty_restore_verify "gifty_restore_verify_last_success 0"; die "$1"; }

log "Verifying $latest"
"$(dirname "$0")/restore-postgres.sh" "$latest" --into "$scratch" || fail "restore failed"

findings="$(compose exec -T postgres psql -v ON_ERROR_STOP=1 --username gifty_migrator --dbname "$scratch" \
  --tuples-only --no-align --field-separator ' | ' <"$DEPLOY_DIR/scripts/sql/ledger-invariants.sql")" || fail "invariant query failed"
if [ -n "$findings" ]; then
  log "Invariant findings:"
  printf '%s\n' "$findings" >&2
  fail "ledger invariants violated in the restored copy"
fi

triggers="$(compose exec -T postgres psql --username gifty_migrator --dbname "$scratch" --tuples-only --no-align \
  -c "SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text IN ('ledger_entries','ledger_transactions','audit_logs');")"
[ "${triggers:-0}" -ge 3 ] || fail "append-only triggers missing in the restored copy ($triggers found)"

compose exec -T postgres psql --username gifty_migrator --dbname postgres -c "DROP DATABASE \"$scratch\";" >/dev/null
write_metric_file gifty_restore_verify "gifty_restore_verify_last_success 1
gifty_restore_verify_last_success_timestamp_seconds $(date +%s)"
log "Restore verification OK: $latest"
