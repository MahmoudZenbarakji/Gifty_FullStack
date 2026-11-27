#!/usr/bin/env bash
# Shared helpers for the GIFTY deploy scripts. Source this file; do not execute it.

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC2034
REPO_ROOT="$(cd "$DEPLOY_DIR/.." && pwd)"
ENV_FILE="${GIFTY_ENV_FILE:-$DEPLOY_DIR/.env.production}"
COMPOSE_FILE="$DEPLOY_DIR/docker-compose.prod.yml"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

load_env() {
  [ -f "$ENV_FILE" ] || die "Missing $ENV_FILE (copy deploy/.env.production.example and fill it in)"
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
}

SMS_EGRESS_FILE="$DEPLOY_DIR/docker-compose.sms-egress.yml"

# True when the env file selects the real SMS gateway (api and worker then need outbound access).
sms_egress_enabled() {
  [ -f "$ENV_FILE" ] && grep -Eq '^SMS_PROVIDER=http[[:space:]]*$' "$ENV_FILE"
}

compose() {
  local files=(-f "$COMPOSE_FILE")
  if sms_egress_enabled; then
    files+=(-f "$SMS_EGRESS_FILE")
  fi
  docker compose "${files[@]}" --env-file "$ENV_FILE" "$@"
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

BACKUP_DIR="${BACKUP_DIR:-/var/backups/gifty}"
BACKUP_PASSPHRASE_FILE="${BACKUP_PASSPHRASE_FILE:-/etc/gifty/backup.pass}"
BACKUP_METRICS_DIR="${BACKUP_METRICS_DIR:-$DEPLOY_DIR/textfile}"

alert() {
  # Optional: set ALERT_WEBHOOK_URL to any endpoint that accepts {"text": "..."} (Slack-compatible,
  # or a tiny relay in front of Telegram/email). Failure to alert never fails the caller.
  [ -n "${ALERT_WEBHOOK_URL:-}" ] || return 0
  curl -fsS --max-time 10 -H 'content-type: application/json' \
    -d "{\"text\": \"[gifty:${APP_ENV:-unknown}] $1\"}" "$ALERT_WEBHOOK_URL" >/dev/null 2>&1 || true
}

write_metric_file() {
  # write_metric_file <name> <content>: atomic write for the node-exporter textfile collector.
  mkdir -p "$BACKUP_METRICS_DIR"
  local tmp
  tmp="$(mktemp "$BACKUP_METRICS_DIR/.$1.XXXXXX")"
  printf '%s\n' "$2" >"$tmp"
  chmod 644 "$tmp"
  mv "$tmp" "$BACKUP_METRICS_DIR/$1.prom"
}

encrypt_stream() {
  if [ -f "$BACKUP_PASSPHRASE_FILE" ]; then
    openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass "file:$BACKUP_PASSPHRASE_FILE"
  elif [ "${BACKUP_ALLOW_UNENCRYPTED:-0}" = "1" ]; then
    cat
  else
    die "No passphrase file at $BACKUP_PASSPHRASE_FILE (set BACKUP_ALLOW_UNENCRYPTED=1 to skip encryption, not recommended)"
  fi
}

decrypt_stream() {
  case "$1" in
    *.enc | *.enc.partial) openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$BACKUP_PASSPHRASE_FILE" <"$1" ;;
    *) cat "$1" ;;
  esac
}
