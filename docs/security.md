# Security posture (Phase 5)

Scope: the production and pre-marketing deployment on the Syria server ([deployment-syria.md](./deployment-syria.md)).
Staging on Vercel uses the same application code with `APP_ENV=staging`.

## Secrets

- Every secret comes from environment variables. Nothing is committed: `deploy/.env.production`, certificates and
  generated allowlists are git-ignored. `deploy/.env.production.example` contains placeholders only.
- `deploy/scripts/gen-secrets.sh` prints fresh random values (hex, safe in URLs). `deploy.sh preflight` refuses
  placeholders and wrongly shaped secrets.
- The API refuses to start outside `APP_ENV=local` when: any secret is under 32 characters, equals a known development
  value, or two secrets share a value; the database user is `postgres` or `gifty_migrator`; the database password is
  weak; `AUTH_STUB_MODE` is true; `OTP_EXPOSE_DEV_CODE` is true in production; CORS origins are not plain `https://`
  origins; or the admin allowlist is empty or wide open (`*`, `0.0.0.0/0`, `::/0`).
  ([`deployment-guard.ts`](../apps/api/src/config/deployment-guard.ts))
- Logs redact authorization headers, cookies, tokens, passwords, OTPs and card codes. Logs and metrics never contain
  secret values; the deployment guard prints problem descriptions, not values.
- Secret classes and what happens if they leak or are lost: see [runbooks/secret-rotation.md](./runbooks/secret-rotation.md).
  `CARD_CODE_ENCRYPTION_KEY` and `CARD_CODE_HMAC_PEPPER` must never be rotated casually: they protect issued cards.

## Database least privilege

Two Postgres roles:

| Role | Used by | Rights |
| --- | --- | --- |
| `gifty_migrator` (owner) | `migrate` job, backups | DDL, everything |
| `gifty_app` | api, worker | `SELECT/INSERT/UPDATE` where needed; **no UPDATE/DELETE on ledger and audit tables, no DELETE on `approval_requests`**, no DDL |

The migrate job applies the runtime grants (`GIFTY_RUNTIME_ROLE=gifty_app`,
[`runtime-grants.ts`](../packages/db/src/runtime-grants.ts)) on every deploy. Append-only triggers on the ledger and audit
tables remain as a second line of defence. CI re-runs the DB-backed tests as a restricted role
(`GIFTY_TEST_RUNTIME_ROLE`) so nothing silently depends on elevated rights.

## Client IP trust model

Several controls depend on the client address: the admin allowlist, per-IP rate limits, audit metadata.

- The API runs Fastify with `trustProxy: true` and trusts the **first** `X-Forwarded-For` entry. This is only safe because
  the API is never reachable except through the Next.js BFFs, which sit behind nginx.
- nginx **overwrites** `X-Forwarded-For` with `$remote_addr`; it never appends client-supplied values. A visitor cannot
  spoof an allowlisted address (CI checks this against the booted stack).
- If the domain is proxied by Cloudflare, run `deploy/scripts/update-cloudflare-ips.sh`: nginx then trusts
  `CF-Connecting-IP` only for requests arriving from Cloudflare ranges. If you are not behind Cloudflare, do not enable it.
- Do not publish the API (4000), worker metrics (9101) or any other port. The Compose networks `backend` and `metrics` are
  internal, and the BFFs forward the client address to the API.

## Admin IP allowlist

`ADMIN_IP_ALLOWLIST` (IPv4 addresses, IPv4 CIDRs such as `203.0.113.0/24`, exact IPv6 addresses) is enforced three times:

1. nginx: `deploy/scripts/render-admin-allowlist.sh` renders `nginx/admin-allowlist.conf` (`allow ...; deny all;`) and the
   admin vhost includes it. Non-listed addresses get 403 before reaching Next.js.
2. The admin Next.js middleware.
3. The API `AdminIpAllowlistGuard` on every admin route.

Use a static office/VPN egress address, not a home connection. If you lock yourself out: SSH to the server, edit
`ADMIN_IP_ALLOWLIST` in `.env.production`, run `deploy/scripts/render-admin-allowlist.sh` and `deploy.sh up`. Admin login
additionally requires a password and TOTP, with an 8 hour absolute and 30 minute idle session by default.

## Rate-limit review

Redis-backed counters in [`rate-limiter.ts`](../apps/api/src/common/rate-limiter.ts), plus nginx limits at the edge.

| Control | Limit |
| --- | --- |
| OTP request per destination | 3 per 10 min, 10 per day, 60 s resend cooldown (see [sms.md](./sms.md)) |
| OTP request per IP | 20 per hour |
| OTP request, all customers | 300 per hour (SMS cost cap) |
| OTP verify per destination | 15 per 15 min (OTP also locks after repeated failures) |
| Staff login per IP (merchant, partner, admin) | 40 per 15 min |
| Partner login failures per account | locked after 5 failures |
| Card reveal per user | 30 per hour |
| Order create per user | 20 per hour |
| Order pay per user | 30 per hour |
| Admin search per user | bounded per window |
| nginx general | 30 requests/s per IP (burst allowed), connection cap per IP |
| nginx session (login/verify endpoints) | 30 requests/min per IP |

Findings from the review:

- The limiter **fails open** if Redis is unreachable (availability over blocking all logins). The nginx limits still apply
  and the readiness endpoint and the `GiftyTargetDown` alert surface it. Changing this to fail closed would take the product down whenever Redis restarts,
  so it was left as is; revisit if abuse appears.
- Limits are per IP and per account, so a shared mobile-carrier NAT can trip IP limits. The OTP-per-IP limit (20/hour) is
  the one most likely to matter; raise it if testers behind one carrier hit it.
- Money-moving writes are additionally protected by idempotency keys and ledger invariants, not just rate limits.

## CORS, cookies, TLS, headers

- CORS: an explicit list of `https://` origins (`CORS_ORIGINS`, generated from the four hostnames); credentials allowed.
  Browsers do not call the API at all; they call the Next.js BFFs. CORS is defence in depth.
- Session cookies are set by the BFFs: `HttpOnly`, `Secure` when `NODE_ENV=production` (always true in the images),
  `SameSite=Strict` for admin and `Lax` for web, merchant and partner, `Path=/`.
- nginx: TLS 1.2/1.3 only, HSTS (`max-age=31536000; includeSubDomains`) and `Cross-Origin-Opener-Policy`; port 80 only
  redirects (and serves ACME challenges); unknown hostnames are rejected at the TLS handshake; `server_tokens off`;
  request bodies limited to 1 MB. The Next.js apps add `X-Frame-Options: DENY`, `X-Content-Type-Options`,
  `Referrer-Policy` and `Permissions-Policy`, and no longer send `X-Powered-By`.
- API responses: `nosniff`, `no-store` on API paths, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, a locked
  down CSP (`default-src 'none'`) and HSTS. Swagger is disabled in production.
- Not done: a strict Content-Security-Policy for the Next.js apps. It needs per-request nonces and testing against the
  Arabic RTL UI; tracked as a follow-up. The risk is reduced by React escaping and the absence of user-supplied HTML.
- Containers: all run as the non-root `node` user, read-only root filesystem with tmpfs for `/tmp`, `cap_drop: ALL`,
  `no-new-privileges`, no published ports except nginx.

## Provisioning and audit

- Production has no seed data and no default users. Accounts are created with the provisioning CLI, which prints a random
  password and TOTP secret once and writes an audit row (`provision-cli:<operator>`) with no secret material.
- Corrections to money require two distinct admins (maker-checker); during the solo pilot this means two separate admin
  accounts held by the same founder, see [ARCHITECTURE.md](./ARCHITECTURE.md).
- The ledger and audit tables are append-only (grants and triggers). A weekly restore verification re-checks ledger
  invariants on a restored copy.

## Dependency audit

CI (`.github/workflows/security.yml`) runs on every PR, push to master, and weekly:

- `pnpm audit --prod` fails on any high or critical advisory except the accepted exceptions below.
- CodeQL (JavaScript/TypeScript, `security-extended`; SARIF is kept as a build artifact because the private repository has no
  GitHub Advanced Security, so there is no Security tab and no GitHub dependency-review action), a gitleaks secret scan
  (`.gitleaks.toml` allowlists the documented local-development fixtures only), and shellcheck on `deploy/scripts`
  (in the deploy workflow).
- Dependabot opens weekly grouped npm updates and monthly updates for GitHub Actions and Docker.

State at the time of this phase (`pnpm audit`):

- Fixed: `postcss` and `tinypool` via `pnpm.overrides` in the root `package.json`.
- Accepted: **zod 3.x, `GHSA-mrhx-c7xc-m3w5` (high)**, patched only in zod 4. The environment-schema and contract packages
  use zod 3 APIs throughout; migrating is a larger change than this phase. Mitigations: the API's request body size limit
  (Fastify) and nginx's 1 MB `client_max_body_size` bound input sizes, and request payloads are small structured JSON. The
  security workflow lists this ID explicitly so a new advisory still fails CI. Remove the entry when zod is upgraded.
- Dev-only (not shipped in the runtime images): advisories in `esbuild`, `vitest` and related tooling. They are reported
  informationally by the workflow.

## Out of scope for the pilot (by decision)

Real PSP and email provider (stubbed; the SMS adapter exists but is untested against a real vendor), WAF, intrusion detection, multi-host high availability, penetration test.
Recommended before real money flows at scale: an external penetration test, a WAF or Cloudflare in front, and a second
backup location in another jurisdiction.
