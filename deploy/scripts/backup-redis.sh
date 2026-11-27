#!/usr/bin/env bash
# Optional encrypted copy of the Redis RDB snapshot. Redis holds queues, locks and rate-limit counters;
# Postgres (outbox + ledger) is the source of truth, so losing Redis is recoverable. AOF is on
# (appendfsync everysec) in the container; this is only for extra safety.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
require_cmd docker
require_cmd openssl
load_env

umask 077
mkdir -p "$BACKUP_DIR/redis"
before="$(compose exec -T redis sh -c 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli LASTSAVE' | tr -d '\r')"
compose exec -T redis sh -c 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli BGSAVE' >/dev/null
for _ in $(seq 1 60); do
  now="$(compose exec -T redis sh -c 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli LASTSAVE' | tr -d '\r')"
  [ "$now" != "$before" ] && break
  sleep 1
done
[ "$now" != "$before" ] || die "BGSAVE did not finish within 60s"

ext="rdb"
[ -f "$BACKUP_PASSPHRASE_FILE" ] && ext="rdb.enc"
out="$BACKUP_DIR/redis/redis-$(date -u +%Y%m%dT%H%M%SZ).$ext"
compose exec -T redis cat /data/dump.rdb | encrypt_stream >"$out"
[ -s "$out" ] || die "Redis backup is empty"
ls -1t "$BACKUP_DIR"/redis/redis-* | tail -n +8 | xargs -r rm -f
log "Redis backup OK: $out"
