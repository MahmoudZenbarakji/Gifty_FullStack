#!/usr/bin/env bash
# GIFTY deploy helper for the Syria server (Docker Compose on a single host).
#
#   deploy.sh preflight                 validate env file, certs and compose config
#   deploy.sh build [version]           build all images locally (tags: <version> and latest)
#   deploy.sh export-images [file]      docker save every image (for servers that cannot reach registries)
#   deploy.sh import-images <file>      docker load them on the server
#   deploy.sh up                        preflight, migrate, start the stack (add MONITORING=1 for monitoring)
#   deploy.sh down                      stop the stack (data volumes are kept)
#   deploy.sh status                    container state and health
#   deploy.sh logs [service...]         follow logs
#   deploy.sh smoke                     check health endpoints from inside the stack
#   deploy.sh provision <args...>       run the production provisioning CLI inside the api container
#   deploy.sh rollback <version>        restart the stack on a previously built image tag
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

IMAGE_PREFIX_DEFAULT="gifty"
APPS=(api worker web merchant partner admin)

app_target() { case "$1" in api | worker) echo "$1" ;; *) echo next ;; esac; }

cmd_preflight() {
  require_cmd docker
  require_cmd openssl
  load_env
  local problems=0
  fail() { log "preflight: $1"; problems=$((problems + 1)); }

  for var in APP_ENV WEB_HOST MERCHANT_HOST PARTNER_HOST ADMIN_HOST POSTGRES_PASSWORD GIFTY_APP_PASSWORD REDIS_PASSWORD \
    SESSION_HMAC_SECRET OTP_HMAC_SECRET PAYMENT_WEBHOOK_SECRET CARD_CODE_HMAC_PEPPER CARD_CODE_ENCRYPTION_KEY \
    TOTP_ENCRYPTION_KEY ADMIN_IP_ALLOWLIST; do
    value="${!var:-}"
    if [ -z "$value" ]; then fail "$var is empty"; fi
    case "$value" in *CHANGE_ME* | *change_me*) fail "$var still has a placeholder value" ;; esac
  done
  case "${APP_ENV:-}" in production | testing) ;; *) fail "APP_ENV must be production or testing on the server" ;; esac
  for key in CARD_CODE_HMAC_PEPPER CARD_CODE_ENCRYPTION_KEY TOTP_ENCRYPTION_KEY SESSION_HMAC_SECRET OTP_HMAC_SECRET PAYMENT_WEBHOOK_SECRET; do
    [[ "${!key:-}" =~ ^[0-9a-fA-F]{64}$ ]] || fail "$key must be 64 hex characters (deploy/scripts/gen-secrets.sh)"
  done
  for key in POSTGRES_PASSWORD GIFTY_APP_PASSWORD REDIS_PASSWORD; do
    [[ "${!key:-}" =~ ^[0-9a-zA-Z]{16,}$ ]] || fail "$key must be alphanumeric and at least 16 characters (URL-safe)"
  done
  if [ "${APP_ENV:-}" = production ] && [ "${OTP_EXPOSE_DEV_CODE:-false}" = true ]; then
    fail "OTP_EXPOSE_DEV_CODE must be false in production"
  fi
  case "${SMS_PROVIDER:-stub}" in
    stub)
      if [ "${APP_ENV:-}" = production ]; then
        log "preflight WARNING: SMS_PROVIDER=stub with APP_ENV=production, customers cannot receive login codes (docs/sms.md)"
      fi
      ;;
    http)
      for var in SMS_HTTP_URL SMS_HTTP_API_KEY; do
        value="${!var:-}"
        if [ "$var" = SMS_HTTP_API_KEY ] && [ "${SMS_HTTP_AUTH:-bearer}" = none ]; then continue; fi
        if [ -z "$value" ]; then fail "$var is empty (required when SMS_PROVIDER=http)"; fi
        case "$value" in *CHANGE_ME* | *change_me*) fail "$var still has a placeholder value" ;; esac
      done
      case "${SMS_HTTP_URL:-}" in
        https://*) ;;
        http://*) [ "${SMS_HTTP_ALLOW_INSECURE:-false}" = true ] || fail "SMS_HTTP_URL must be https (or set SMS_HTTP_ALLOW_INSECURE=true knowingly)" ;;
        *) fail "SMS_HTTP_URL must start with https://" ;;
      esac
      ;;
    *) fail "SMS_PROVIDER must be stub or http" ;;
  esac
  local certs="${GIFTY_CERTS_DIR:-$DEPLOY_DIR/certs}"
  [ -s "$certs/fullchain.pem" ] || fail "TLS certificate missing: $certs/fullchain.pem"
  [ -s "$certs/privkey.pem" ] || fail "TLS key missing: $certs/privkey.pem"

  mkdir -p "${GIFTY_ACME_DIR:-$DEPLOY_DIR/acme}" "$DEPLOY_DIR/textfile" "$DEPLOY_DIR/nginx/real-ip"
  "$DEPLOY_DIR/scripts/render-admin-allowlist.sh" || fail "could not render the admin allowlist"
  compose config --quiet || fail "docker compose config is invalid"

  [ "$problems" -eq 0 ] || die "$problems preflight problem(s); fix them and re-run"
  log "Preflight OK"
}

cmd_build() {
  require_cmd docker
  load_env
  local version="${1:-$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || date -u +%Y%m%d%H%M)}"
  local prefix="${GIFTY_IMAGE_PREFIX:-$IMAGE_PREFIX_DEFAULT}"
  for app in "${APPS[@]}"; do
    log "Building $prefix/$app:$version"
    docker build -f "$REPO_ROOT/docker/Dockerfile" --target "$(app_target "$app")" --build-arg "APP=$app" \
      -t "$prefix/$app:$version" -t "$prefix/$app:latest" "$REPO_ROOT"
  done
  log "Built version $version. To pin it: set GIFTY_VERSION=$version in the env file."
}

cmd_export_images() {
  load_env
  local out="${1:-gifty-images-$(date -u +%Y%m%d).tar}"
  local prefix="${GIFTY_IMAGE_PREFIX:-$IMAGE_PREFIX_DEFAULT}"
  local images=()
  for app in "${APPS[@]}"; do images+=("$prefix/$app:${GIFTY_VERSION:-latest}"); done
  images+=(postgres:16-alpine redis:7-alpine nginx:1.27-alpine)
  docker save "${images[@]}" -o "$out"
  log "Wrote $out ($(du -h "$out" | cut -f1)). Copy it to the server and run: deploy.sh import-images $out"
}

cmd_import_images() {
  [ -f "${1:-}" ] || die "Usage: deploy.sh import-images <file.tar>"
  docker load -i "$1"
}

cmd_up() {
  cmd_preflight
  local profiles=()
  [ "${MONITORING:-0}" = 1 ] && profiles+=(--profile monitoring)
  [ "${MINIO:-0}" = 1 ] && profiles+=(--profile minio)
  log "Starting data stores and running migrations"
  compose up -d postgres redis
  compose up --exit-code-from migrate --abort-on-container-exit migrate 2>&1 | tail -n 20 >&2 || die "Migration failed; the application was not started"
  log "Starting the application"
  compose "${profiles[@]}" up -d --remove-orphans
  cmd_smoke
}

cmd_down() { compose --profile monitoring --profile minio down; }
cmd_status() { compose --profile monitoring --profile minio ps; }
cmd_logs() { compose logs -f --tail 200 "$@"; }

cmd_smoke() {
  load_env
  log "Waiting for the API to become ready"
  for _ in $(seq 1 30); do
    if compose exec -T api curl -fsS http://127.0.0.1:4000/health/ready >/dev/null 2>&1; then
      log "API ready"
      break
    fi
    sleep 2
  done
  compose exec -T api curl -fsS http://127.0.0.1:4000/health/ready >&2 || die "API is not ready"
  echo >&2
  compose exec -T worker curl -fsS http://127.0.0.1:9101/health/ready >&2 || die "Worker is not ready"
  echo >&2
  for app in web merchant partner admin; do
    compose exec -T "$app" curl -fsS http://127.0.0.1:3000/api/health >/dev/null || die "$app is not healthy"
    log "$app healthy"
  done
  log "Smoke test OK"
}

cmd_provision() {
  load_env
  compose exec -T api node dist/provision/cli.js "$@"
}

cmd_rollback() {
  local version="${1:?Usage: deploy.sh rollback <version>}"
  load_env
  GIFTY_VERSION="$version" compose up -d --no-build api worker web merchant partner admin
  log "Rolled the application back to $version (database migrations are NOT reverted)"
}

case "${1:-}" in
  preflight) shift; cmd_preflight "$@" ;;
  build) shift; cmd_build "$@" ;;
  export-images) shift; cmd_export_images "$@" ;;
  import-images) shift; cmd_import_images "$@" ;;
  up) shift; cmd_up "$@" ;;
  down) shift; cmd_down "$@" ;;
  status) shift; cmd_status "$@" ;;
  logs) shift; cmd_logs "$@" ;;
  smoke) shift; cmd_smoke "$@" ;;
  provision) shift; cmd_provision "$@" ;;
  rollback) shift; cmd_rollback "$@" ;;
  *) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
