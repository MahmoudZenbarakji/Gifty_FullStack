# Project GIFTY — Full-Stack Monorepo (Phases 1–7)

Financial-grade gift card platform built for the **Syria launch market** with four isolated web surfaces, a modular-monolith API, BullMQ background workers, and a PostgreSQL 16 append-only double-entry ledger.

## Locked Decisions (Pilot Baseline)

- **Launch Market:** Syria (`MARKET_COUNTRY_CODE=SY`; every monetary table carries an explicit ISO-4217 `currency_code`).
- **Hosting & Environments:**
  - **Pre-marketing testing & production:** full stack (four web apps, `apps/api`, `apps/worker`, PostgreSQL 16, Redis 7, MinIO) hosted on a **Syria-based server**, with strictly isolated databases, Redis instances, storage, and secrets.
  - **Staging only:** **Vercel** hosts the four Next.js apps (`web`, `merchant`, `partner`, `admin`), pointing to the test API on the Syria server.
  - **Edge:** Cloudflare DNS / WAF / TLS with IP allowlisting on `admin.*`.
- **Payments:** Online rails (Bank Card, Syriatel Cash, MTN Cash, ShamCash) remain **experimental stubs** (`ONLINE_PAYMENTS_MODE=stub`) during the pilot. **Partner cash (`Redeem`) is the real pilot payment path.**
- **Governance (Solo Founder):** Two-admin **maker-checker** is strictly enforced even for a solo operator via two distinct `company_admin` accounts (`requested_by_admin_id <> approved_by_admin_id` enforced at the database level) and an immutable audit trail.
- **Money Representation:** All monetary amounts are strictly **integer minor units (`BIGINT`)** with explicit `currency_code` — never floats.

## Repository Layout

```text
.
├── apps/
│   ├── web/          # Customer website (Next.js App Router, next-intl RTL/LTR, port 3000)
│   ├── merchant/     # Merchant portal (Next.js App Router, branch-scoped, port 3001)
│   ├── partner/      # Partner portal (Next.js App Router, cash Redeem path, port 3002)
│   ├── admin/        # Company admin dashboard (Next.js App Router, IP-restricted, port 3003)
│   ├── api/          # NestJS + Fastify modular monolith (REST, OpenAPI, Auth/RBAC, Health, port 4000)
│   └── worker/       # BullMQ background job processor (outbox relay, notifications, reconciliation)
├── packages/
│   ├── config/       # Shared TS/ESLint configs, Zod env schemas, integer minor-unit money, RBAC/realms, i18n
│   ├── db/           # Drizzle ORM schema, PostgreSQL 16 SQL migrations, append-only triggers, financial stubs
│   └── ui/           # Shared RTL-aware React UI primitives & CSS tokens
├── docker/           # Local PostgreSQL init scripts and the production Dockerfile (api, worker, Next.js apps)
├── deploy/           # Production/pre-marketing stack for the Syria server: compose, nginx, backups, monitoring
├── docs/             # Architecture, deployment, security and runbooks
├── docker-compose.yml  # Local development services only
├── .env.example
└── .github/workflows/  # ci.yml, security.yml, deploy-config.yml
```

## Prerequisites

- **Node.js** `>= 22.0.0`
- **pnpm** `10.x` (`corepack enable`)
- **Docker** & **Docker Compose** (for local PostgreSQL 16 and Redis 7)

## Quick Start (Local Development)

1. **Copy environment template:**

   ```bash
   cp .env.example .env
   ```

2. **Start PostgreSQL 16 and Redis 7:**

   ```bash
   docker compose up -d
   # Optional: also start MinIO (S3) and Mailpit (local email sink)
   docker compose --profile dev-tools up -d
   ```

3. **Install dependencies, build packages, migrate and seed local demo data:**

   ```bash
   pnpm install
   pnpm build     # packages export dist/; required before db:seed and pnpm dev
   pnpm db:migrate
   pnpm db:seed   # rich demo data + every demo login (refuses outside local/testing)
   ```

   `pnpm demo:totp` builds `@gifty/domain` on demand, so it works after install without a full monorepo build.

4. **Run all apps in development mode:**

   ```bash
   pnpm dev
   ```

   The API dev server runs through `@swc-node/register` (`node -r @swc-node/register --watch src/main.ts`). It keeps the TypeScript decorator metadata NestJS dependency injection needs, which `tsx` (esbuild) drops, so guards such as `RealmAuthGuard` resolve correctly.

   - Customer Web: `http://localhost:3000` (defaults to `/ar` RTL, toggle to `/en` LTR)
   - Merchant Portal: `http://localhost:3001`
   - Partner Portal: `http://localhost:3002`
   - Company Admin: `http://localhost:3003`
   - Backend API: `http://localhost:4000` (`/health/live`, `/health/ready`, `/docs`, `/foundation/status`)

> **Local demo guide:** [`docs/local-demo.md`](docs/local-demo.md) lists every seeded merchant, customer, card and staff
> login (password + TOTP), how to read the stub customer OTP and how to print current TOTP codes
> (`pnpm --silent demo:totp`). Optional: `SEED_FIXED_TOTP_SECRET=<base32> pnpm db:seed` gives all demo staff one secret.

### Try the Phase 2 cash flow

1. Open `http://localhost:3000/ar`, sign in with `+963911111111` (the dev OTP is shown on screen), pick a gift card and choose **pay at a partner shop** — you get a payment code and QR.
2. Open `http://localhost:3002/ar`, sign in with the seeded cashier (email, password, TOTP from the seed output), look up the code and press **Redeem**.
3. The customer page flips to *Paid* immediately (SSE, polling fallback) and the card appears under **My cards** (balance, history, reveal code).

### Try the Phase 3 merchant deduct

1. Open `http://localhost:3001/ar` and sign in as `cashier@demo-cafe.gifty.test` (password and TOTP secret are printed by `pnpm db:seed`).
2. Enter the seeded card code `DEMK-2222-3333-4444`, look it up, enter an amount up to the balance and press **Deduct** once.
3. Open the receipt (print or download), then check **My cards** for the demo customer: the balance and history are updated.

### Try the Phase 4 admin corrections (maker-checker)

1. Open `http://localhost:3003/ar` (from an allowlisted IP — `ADMIN_IP_ALLOWLIST`, default localhost) and sign in as `requester@admin.gifty.test`; password and TOTP secret are printed by `pnpm db:seed`.
2. Under **Cards**, search for `DEMK-2222-3333-4444`, choose a correction (balance adjustment, reverse a merchant deduction, or void a partner Redeem), give a reason and submit. The request page shows the before/after balance and the exact ledger lines; the requester cannot approve it.
3. Sign out, sign in as `approver@admin.gifty.test` (its own TOTP secret), open **Approvals** and approve. The card balance, the ledger lines on the card page and the audit log update; the customer's card history shows an adjustment.

### Try the Phase 7 settlements and reports

1. Provision with a commission, or use the seed (merchant 5%, partner 2%): `pnpm --filter @gifty/api provision partner ... --commission-bps 200`.
2. After a few Redeems and deductions, open **Reports** in the partner (`:3002`) and merchant (`:3001`) apps as a shop/branch manager or admin: pick a period, review totals and download CSV.
3. As `requester@admin.gifty.test` open **Settlements -> New settlement**, choose the partner or merchant and a period, preview the ledger lines and send for approval.
4. Sign in as `approver@admin.gifty.test`, open the settlement and approve; then confirm the cash movement with a payment reference. The partner/merchant **Reports** page shows the settlement and progress.

`pnpm dev` starts the API, worker and all web apps; the worker is required for live updates and notifications.

## Workspace Commands

```bash
pnpm build        # Build all packages and apps via Turborepo
pnpm typecheck    # Strict TypeScript typechecking across the workspace
pnpm lint         # ESLint across all packages and apps
pnpm test         # Vitest unit tests across workspace packages and services
pnpm db:generate  # Generate Drizzle SQL migrations from packages/db/src/schema
pnpm db:migrate   # Apply SQL migrations to DATABASE_URL
```

## Deployment, Operations & Security (Phase 5)

- [`docs/deployment-syria.md`](./docs/deployment-syria.md): production/pre-marketing deployment on the Syria server (Docker Compose, nginx TLS, offline image transfer, first-boot provisioning, cron jobs, rollback).
- [`docs/security.md`](./docs/security.md): secrets, client-IP trust model, admin allowlist, rate-limit review, cookie/CORS/TLS settings, dependency audit.
- [`docs/runbooks/`](./docs/runbooks): backup and restore, incident response, ledger invariant violation, secret rotation.
- `deploy/scripts/deploy.sh` is the single entry point (`preflight`, `build`, `up`, `provision`, `rollback`, ...).

Observability: every service exposes `/health/live` and `/health/ready` (the API and worker also expose Prometheus `/metrics` on internal networks only) and logs structured JSON with correlation ids. The Compose `monitoring` profile adds Prometheus, Alertmanager, Grafana and Loki.

CI runs build, typecheck, lint and tests (also as the least-privilege DB role), DB invariants, a security workflow (dependency audit, CodeQL, secret scan) and a deploy workflow that builds the images and boots the full production stack.

## Architecture & Phase Scope

See [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) for the Phase 1 system topology, multi-realm auth boundaries, append-only ledger/audit guarantees, idempotency & outbox patterns, and maker-checker governance.
