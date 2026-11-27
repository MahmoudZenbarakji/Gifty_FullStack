#!/usr/bin/env bash
# Prints fresh random values for every secret in deploy/.env.production. Nothing is written to disk.
# Paste the output into the env file. All values are hex so they are safe inside URLs.
set -euo pipefail
command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }
hex() { openssl rand -hex "$1"; }
cat <<OUT
POSTGRES_PASSWORD=$(hex 24)
GIFTY_APP_PASSWORD=$(hex 24)
REDIS_PASSWORD=$(hex 24)
SESSION_HMAC_SECRET=$(hex 32)
OTP_HMAC_SECRET=$(hex 32)
PAYMENT_WEBHOOK_SECRET=$(hex 32)
CARD_CODE_HMAC_PEPPER=$(hex 32)
CARD_CODE_ENCRYPTION_KEY=$(hex 32)
TOTP_ENCRYPTION_KEY=$(hex 32)
GRAFANA_ADMIN_PASSWORD=$(hex 16)
OUT
echo "BACKUP_PASSPHRASE (store in /etc/gifty/backup.pass, mode 0400, and in your password manager):" >&2
hex 32 >&2
