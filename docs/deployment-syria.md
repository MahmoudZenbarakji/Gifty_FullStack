# Deploying GIFTY on the Syria server

This is the production and pre-marketing deployment. Staging is Vercel only and does not use any of this.
Everything lives in [`deploy/`](../deploy) and [`docker/Dockerfile`](../docker/Dockerfile).

What runs on the server (Docker Compose project `gifty`):

| Service | Purpose | Exposed |
| --- | --- | --- |
| `nginx` | TLS termination, host routing, rate limits, admin allowlist | 80, 443 (only published ports) |
| `web`, `merchant`, `partner`, `admin` | Next.js apps (BFF to the API) | internal |
| `api` | NestJS/Fastify API | internal (`backend` network) |
| `worker` | BullMQ outbox relay, notifications, reconciliation | internal |
| `migrate` | One-shot migration job (also applies least-privilege grants) | none |
| `postgres` 16, `redis` 7 | Data stores (Redis has AOF on) | internal |
| `monitoring` profile | Prometheus, Alertmanager, Grafana, Loki, Promtail, exporters | Grafana on `127.0.0.1:3030` only |
| `minio` profile | Object storage, not used by the application yet | none |

Browsers only ever talk to nginx and the Next.js apps. The API, worker metrics, Postgres and Redis are on internal
Docker networks and are never published.

## 1. Prerequisites (what only you can provide)

- A Linux server (Ubuntu 22.04/24.04 LTS recommended), 4 vCPU, 8 GB RAM, 100 GB disk or more, root/sudo access.
- Docker Engine 24+ with the Compose plugin v2, plus `openssl`, `curl`, `rsync`, `git`.
- DNS: one record per hostname (web, merchant, partner, admin) pointing at the server (or at Cloudflare).
- A TLS certificate that covers the four hostnames (section 3).
- Your office/VPN egress IP address for the admin allowlist.
- An off-host place for backups (second server, or a drive you rotate), reachable by `rsync`/`ssh`.

Syria-specific note: Docker Hub and several registries may be blocked or unreliable from the server. Build the images
on a machine with unrestricted access and ship them as a tarball (section 5, option B).

## 2. Get the code and create the env file

```bash
sudo mkdir -p /opt/gifty && sudo chown "$USER" /opt/gifty
git clone https://github.com/MahmoudZenbarakji/Gifty_FullStack.git /opt/gifty
cd /opt/gifty/deploy
cp .env.production.example .env.production
chmod 600 .env.production
scripts/gen-secrets.sh        # prints values for every secret; paste them into .env.production
```

Fill in the hostnames, `ADMIN_IP_ALLOWLIST`, and set `APP_ENV`:

- `production`: live. Customers need `SMS_PROVIDER=http` to receive login codes, see "Customer OTP" below.
- `testing`: pre-marketing on the same server. Same hardening, but `OTP_EXPOSE_DEV_CODE=true` is permitted so testers
  can sign in without SMS. Use this until an SMS gateway account exists.

Rules for the env file:

- No spaces in values (it is read by `source`). No quotes needed.
- Secrets are 64 hex characters; database and Redis passwords are alphanumeric. `gen-secrets.sh` already does this.
- Keep an offline copy of all six application secrets. Losing `CARD_CODE_ENCRYPTION_KEY` or `CARD_CODE_HMAC_PEPPER`
  makes every issued gift card unreadable or unverifiable. This is not recoverable.
- `chmod 600`, owned by the deploy user, never committed (it is git-ignored).

Generate the backup passphrase once and store it in a password manager and a sealed offline copy:

```bash
sudo mkdir -p /etc/gifty && openssl rand -hex 32 | sudo tee /etc/gifty/backup.pass >/dev/null
sudo chmod 400 /etc/gifty/backup.pass && sudo chown "$USER" /etc/gifty/backup.pass
```

## 3. TLS

nginx expects `fullchain.pem` and `privkey.pem` in `GIFTY_CERTS_DIR` (default `deploy/certs`). Choose one:

**A. Let's Encrypt (certbot, HTTP-01).** nginx serves `/.well-known/acme-challenge/` from `GIFTY_ACME_DIR` on port 80.
Start nginx with a temporary self-signed certificate first, then:

```bash
sudo certbot certonly --webroot -w /opt/gifty/deploy/acme \
  -d web.example.sy -d merchant.example.sy -d partner.example.sy -d admin.example.sy
sudo ln -sf /etc/letsencrypt/live/web.example.sy/fullchain.pem /opt/gifty/deploy/certs/fullchain.pem
sudo ln -sf /etc/letsencrypt/live/web.example.sy/privkey.pem   /opt/gifty/deploy/certs/privkey.pem
```

Renewal cron (certbot renews, then nginx reloads): `0 4 * * * certbot renew -q --deploy-hook "docker compose -f /opt/gifty/deploy/docker-compose.prod.yml --env-file /opt/gifty/deploy/.env.production exec -T nginx nginx -s reload"`.
Symlinks into `/etc/letsencrypt` do not resolve inside the container; copy the files instead if you set
`GIFTY_CERTS_DIR` to a directory that contains symlinks.

**B. Cloudflare in front (proxied) with a Cloudflare Origin Certificate.** Create an Origin Certificate in the
Cloudflare dashboard, save the two PEM files as above, set SSL mode to "Full (strict)". Then you must also make nginx
see real visitor addresses, otherwise the admin allowlist and per-IP rate limits would only ever see Cloudflare:

```bash
deploy/scripts/update-cloudflare-ips.sh        # writes deploy/nginx/real-ip/cloudflare.conf
docker compose ... exec -T nginx nginx -s reload
# monthly cron: 0 5 1 * * /opt/gifty/deploy/scripts/update-cloudflare-ips.sh && ... reload
```

Do not run option B's script if you are NOT behind Cloudflare. A plain direct setup must keep nginx's default
(`$remote_addr` is the TCP peer). See [security.md](./security.md#client-ip-trust-model).

## 4. Firewall

Allow only 22 (restrict by IP if you can), 80 and 443. Everything else stays closed; the stack does not need any
other inbound port. Grafana is reached through an SSH tunnel: `ssh -L 3030:127.0.0.1:3030 user@server`.
Note that Docker publishes ports by editing iptables and can bypass `ufw`; the stack only publishes 80/443 (and
Grafana on loopback), so this is safe as shipped. Do not add `ports:` entries to other services.

## 5. Get the images onto the server

Images are built from [`docker/Dockerfile`](../docker/Dockerfile) (multi-stage, non-root, production dependencies only,
Next.js standalone output). Compose uses `pull_policy: never` for the six application images.

**A. Build on the server** (needs access to Docker Hub for base images and the npm registry):

```bash
cd /opt/gifty && deploy/scripts/deploy.sh build          # tags <git-sha> and latest
```

**B. Build elsewhere, ship a tarball** (recommended when registries are blocked):

```bash
# on a machine with internet access, from a checkout of the same commit
deploy/scripts/deploy.sh export-images gifty-images.tar  # includes postgres, redis and nginx base images
scp gifty-images.tar user@server:/opt/gifty/
# on the server
deploy/scripts/deploy.sh import-images /opt/gifty/gifty-images.tar
```

The monitoring/minio images are not in the tarball; pull or `docker save` them separately if you enable those profiles.

## 6. First boot

```bash
cd /opt/gifty
deploy/scripts/deploy.sh preflight     # env, secrets format, certs, allowlist render, compose config
deploy/scripts/deploy.sh up            # starts postgres/redis, runs migrate, starts the stack, runs the smoke test
MONITORING=1 deploy/scripts/deploy.sh up    # same, plus Prometheus/Grafana/Loki
deploy/scripts/deploy.sh status
```

`up` is idempotent and safe to re-run. It refuses to start the application if migrations fail.

### Provision the first accounts (nothing is seeded in production)

The local seed data is never loaded. Create accounts with the provisioning CLI; credentials (a random password and a
TOTP secret as an `otpauth://` URI) are printed once. Scan the URI into an authenticator app and store the password in a
password manager. Every provisioning action is written to the audit log (`provision-cli:<operator>`, no secrets).

```bash
deploy/scripts/deploy.sh provision admin --email you@company.sy --name "Mahmoud" --role company_super_admin
# a second admin is required for maker-checker approvals:
deploy/scripts/deploy.sh provision admin --email second@company.sy --name "Approver" --role company_operations
deploy/scripts/deploy.sh provision merchant --slug demo --legal-name "Demo LLC" --name-ar "..." --name-en "Demo" \
  --branch-code B1 --branch-name-ar "..." --branch-name-en "Main" --city Damascus
deploy/scripts/deploy.sh provision merchant-staff --merchant demo --email cashier@demo.sy --name "Cashier" --role merchant_cashier --branch-code B1
deploy/scripts/deploy.sh provision product --merchant demo --name-ar "..." --name-en "Gift card" --fixed-amounts 5000000,10000000 --min 1000000 --max 50000000
deploy/scripts/deploy.sh provision partner --slug shop --legal-name "Shop Co" ... --shop-code S1 ...
deploy/scripts/deploy.sh provision partner-staff --partner shop --email clerk@shop.sy --name "Clerk" --role <role> --shop-code S1
```

Run `deploy/scripts/deploy.sh provision` with no arguments for the full usage. Amounts are SYP minor units (1 SYP = 100).
The two-admin rule means you need two distinct admin accounts to approve corrections; the pilot rule is documented in
[ARCHITECTURE.md](./ARCHITECTURE.md).

### Customer OTP

Customers sign in with an SMS code. The default `SMS_PROVIDER=stub` sends nothing, so with `APP_ENV=production` customers
cannot sign in until a gateway is configured (the code is never returned to the browser in production). For
pre-marketing testers use `APP_ENV=testing` with `OTP_EXPOSE_DEV_CODE=true`.

To go live, set `SMS_PROVIDER=http` plus the gateway URL, API key and sender ID in `deploy/.env.production`. The generic
HTTP adapter is configured entirely by env, `deploy.sh preflight` validates it, and `deploy.sh up` gives only the `api`
and `worker` containers outbound access (an extra `egress` network) when it is enabled. Full instructions, the list of
secrets and the vendor checklist: [sms.md](./sms.md).

## 7. Backups (cron)

```cron
# /etc/cron.d/gifty  (runs as the deploy user, which must be in the docker group)
0 2 * * *   deploy  /opt/gifty/deploy/scripts/backup-postgres.sh   >>/var/log/gifty-backup.log 2>&1
15 2 * * *  deploy  /opt/gifty/deploy/scripts/backup-redis.sh      >>/var/log/gifty-backup.log 2>&1
30 3 * * 0  deploy  /opt/gifty/deploy/scripts/verify-restore.sh    >>/var/log/gifty-backup.log 2>&1
```

- Backups are `pg_dump -Fc`, encrypted with AES-256 (`/etc/gifty/backup.pass`), checksummed, kept 14 daily and 12 monthly.
  Set `BACKUP_REMOTE=user@host:/path/` to rsync every backup off the server. A backup that exists only on the same disk
  is not a backup.
- `verify-restore.sh` restores the newest backup into a scratch database, checks the ledger invariants
  ([`deploy/scripts/sql/ledger-invariants.sql`](../deploy/scripts/sql/ledger-invariants.sql)) and writes a metric that
  Prometheus alerts on if verification fails or goes stale.
- Redis holds queues, locks and rate-limit counters only; Postgres (outbox + ledger) is the source of truth.
  AOF (`appendfsync everysec`) is on and `backup-redis.sh` keeps an extra encrypted RDB copy.
- Procedures: [runbooks/backup-restore.md](./runbooks/backup-restore.md).

## 8. Monitoring

`MONITORING=1 deploy/scripts/deploy.sh up` adds Prometheus (alert rules in `deploy/monitoring/prometheus/alerts.yml`),
Alertmanager, Grafana (dashboard "GIFTY overview" is provisioned), Loki and Promtail. Alertmanager ships with commented
receiver stubs: set a webhook or SMTP details in `deploy/monitoring/alertmanager/alertmanager.yml` when you have
somewhere to send alerts. Until then, check Grafana and the cron log. Endpoints:

- API `GET /health/live`, `GET /health/ready` (database and Redis), `GET /metrics` (internal only; nginx does not route it).
- Worker `GET :9101/health/live`, `/health/ready`, `/metrics` (internal only).
- Next apps `GET /api/health`.
- Logs are structured JSON with a correlation id (`x-correlation-id`), secrets redacted. `docker compose logs api`.

## 9. Updating and rolling back

```bash
git pull && deploy/scripts/deploy.sh build            # or import-images with a new tarball
sed -i 's/^GIFTY_VERSION=.*/GIFTY_VERSION=<new-sha>/' deploy/.env.production
deploy/scripts/backup-postgres.sh                     # always take a backup before migrating
deploy/scripts/deploy.sh up
deploy/scripts/deploy.sh rollback <previous-sha>      # application only; migrations are NOT reverted
```

Migrations are forward-only. Write them so the previous application version still works with the new schema
(expand, then contract). If a migration itself must be undone, restore the pre-deploy backup
([runbooks/backup-restore.md](./runbooks/backup-restore.md)).

## 10. Known limitations

- The Next.js standalone images contain no `public/` directory (the apps have none). Add one to the Dockerfile if static
  files are introduced.
- A strict `Content-Security-Policy` is not set yet (Next.js inline scripts need nonces); see [security.md](./security.md).
- Docker Compose is single host. There is no high availability; the backup and restore procedure is the recovery plan.
- The SMS adapter is implemented and tested against a fake gateway, but it has not been exercised against a real vendor
  (none chosen yet); the real PSP is a stub by decision. Do an end-to-end SMS test from a phone before launch ([sms.md](./sms.md)).
