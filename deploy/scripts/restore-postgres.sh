#!/usr/bin/env bash
# Restore a backup made by backup-postgres.sh.
#
#   restore-postgres.sh <file> [--into <scratch_db>]   restore into a scratch database (default, safe)
#   restore-postgres.sh <file> --replace-live          DESTRUCTIVE: replace the live database
#
# --replace-live stops the application, drops and recreates the database, restores, re-applies the
# least-privilege grants (migrate job) and starts the application again. Take a fresh backup first.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
require_cmd docker
require_cmd openssl
load_env

file="${1:-}"
[ -n "$file" ] && [ -f "$file" ] || die "Usage: $0 <backup-file> [--into <db> | --replace-live]"
shift
target="gifty_restore_check"
live=0
while [ $# -gt 0 ]; do
  case "$1" in
    --into) target="${2:?--into needs a database name}"; shift 2 ;;
    --replace-live) live=1; shift ;;
    *) die "Unknown option: $1" ;;
  esac
done

DB="${POSTGRES_DB:-gifty}"
if [ -f "$file.sha256" ]; then
  log "Checking checksum"
  ( cd "$(dirname "$file")" && sha256sum --check --status "$(basename "$file").sha256" ) || die "Checksum mismatch: $file"
fi

psql_admin() { compose exec -T postgres psql -v ON_ERROR_STOP=1 --username gifty_migrator --dbname postgres "$@"; }

if [ "$live" = 1 ]; then
  target="$DB"
  printf 'This will REPLACE the live database "%s". Type the database name to continue: ' "$target" >&2
  read -r answer
  [ "$answer" = "$target" ] || die "Aborted"
  log "Stopping application containers"
  compose stop web merchant partner admin api worker
fi

log "Recreating database $target"
psql_admin -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$target' AND pid <> pg_backend_pid();" >/dev/null
psql_admin -c "DROP DATABASE IF EXISTS \"$target\";"
psql_admin -c "CREATE DATABASE \"$target\" OWNER gifty_migrator;"

log "Restoring $file into $target"
decrypt_stream "$file" | compose exec -T postgres pg_restore \
  --username gifty_migrator --dbname "$target" --no-owner --role gifty_migrator --exit-on-error --single-transaction

if [ "$live" = 1 ]; then
  log "Re-applying runtime grants and starting the application"
  psql_admin -c "GRANT CONNECT ON DATABASE \"$target\" TO gifty_app;"
  compose run --rm migrate
  compose up -d api worker web merchant partner admin nginx
  log "Live database restored from $file"
else
  log "Restored into scratch database $target (live data untouched)"
fi
