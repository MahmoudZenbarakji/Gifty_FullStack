# Project GIFTY — Phase 1 Architecture

This document captures the technical foundation established in **Phase 1** for Project GIFTY. It aligns with the functional specification and locked pilot decisions for the Syria launch market.

## 1. Deployment & Environment Topology

```text
                      [ Cloudflare DNS / WAF / TLS ]
                        (Edge IP allowlist on admin.*)
          ┌──────────────┬──────────────┬──────────────┬──────────────┐
          ▼              ▼              ▼              ▼              │
     [apps/web]    [apps/merchant] [apps/partner] [apps/admin]        │
     Customer       Merchant UI     Partner UI     Admin UI           │
          └──────────────┴──────────────┴──────────────┘              │
                                │ HTTPS (REST + SSE)                  │
                                ▼                                     │
                 ┌─────────────────────────────┐                      │
                 │   apps/api (NestJS/Fastify) │◄──── Stub PSP ───────┘
                 │  Modular Domain Boundaries  │      (Pilot only)
                 └──────┬───────────────┬──────┘
                        │               │
            ACID TX +   │               │ Queues / Locks /
            Outbox      ▼               ▼ PubSub
                 ┌──────────────────┐  ┌──────────┐
                 │  PostgreSQL 16   │  │ Redis 7  │
                 │ - Operational    │  │ - BullMQ │
                 │ - Ledger (RO*)   │  │ - Limits │
                 │ - Audit  (RO*)   │  │ - PubSub │
                 └────────┬─────────┘  └────┬─────┘
                          │                 │
                          ▼                 ▼
                   ┌──────────────────────────────┐
                   │    apps/worker (BullMQ)      │
                   │ Outbox, notifications, recon │
                   └──────────────┬───────────────┘
                                  ▼
                     [ MinIO (Syria) / Mailpit ]

  * RO = Append-only at DB level (BEFORE UPDATE OR DELETE triggers reject mutation)
```

### Environment Isolation (Locked)

| Environment | Web Surfaces (`web`, `merchant`, `partner`, `admin`) | API, Worker, Postgres 16, Redis 7, MinIO | Notes |
|---|---|---|---|
| **local** | `localhost:3000-3003` | Docker Compose on developer machine | Uses Mailpit + stub adapters |
| **staging** | **Vercel (staging only)** | Calls pre-marketing test API on Syria server | Auto-deploys web apps for UI/staging preview |
| **testing** | Syria-based server | Syria-based server (isolated DB/Redis/MinIO/secrets) | Pre-marketing full-stack verification |
| **production** | Syria-based server | Syria-based server (isolated DB/Redis/MinIO/secrets) | Daily encrypted backups + WAL PITR |

## 2. Monorepo Structure & Modular Boundaries

The workspace uses **Turborepo + pnpm** with strict TypeScript end-to-end:

- **`apps/web`, `apps/merchant`, `apps/partner`, `apps/admin`** — Four physically separated Next.js (App Router) applications with distinct origins, cookies, security headers, and `next-intl` Arabic (default RTL) + English (LTR) localization. Splitting origins guarantees admin bundles and routes never leak to customer/merchant/partner clients and enables independent IP allowlisting on `admin.*`.
- **`apps/api`** — NestJS modular monolith running on the Fastify HTTP adapter. Single-database ACID transactions keep gift-card issuance, partner `Redeem`, and merchant `Deduct` strongly consistent without distributed-transaction complexity.
- **`apps/worker`** — BullMQ worker service sharing `@gifty/config` and `@gifty/db`, handling outbox event relay, notifications (SMS through the shared `@gifty/sms` provider; stub until a gateway account exists, email still stubbed), expiry sweeps, and daily ledger reconciliation.
- **`packages/config` (`@gifty/config`)** — Shared TypeScript/ESLint configs, Zod environment validation, branded integer minor-unit money primitives (`MinorUnits`), auth realms/roles/permissions matrix, and i18n helpers.
- **`packages/db` (`@gifty/db`)** — Drizzle ORM PostgreSQL 16 schema, forward-only SQL migrations, DB-level append-only triggers, and reusable stubs for double-entry ledger posting, audit logging, idempotency keys, and the transactional outbox.
- **`packages/ui` (`@gifty/ui`)** — Shared RTL-aware React layout primitives using logical CSS properties.

## 3. Core Financial & Security Invariants

### 3.1 Integer Minor-Unit Money
- Every monetary value is stored as `BIGINT` minor units (`*_minor`) paired with an explicit 3-letter ISO-4217 `currency_code` (`CHAR(3)`).
- Floating-point numbers are rejected at runtime in `@gifty/config` (`toMinorUnits`) and at the database boundary (`BIGINT`).
- Launch market is Syria (`country_code = 'SY'`). Schema keeps `currency_code` and `country_code` everywhere from Day 1.

### 3.2 Append-Only Double-Entry Ledger & Audit Trail
- `ledger_transactions`, `ledger_entries`, and `audit_logs` are strictly **append-only**.
- PostgreSQL `BEFORE UPDATE OR DELETE` trigger (`gifty_prevent_mutation()`) raises an exception on any attempt to modify or delete posted rows.
- `ledger_entries` enforces `CHECK (amount_minor > 0)`.
- `@gifty/db`'s `validateBalancedLedgerLines` verifies `SUM(debits) === SUM(credits) > 0` in a single currency before posting inside one PostgreSQL transaction.
- All reversals, refunds, and balance adjustments post **new compensating ledger transactions** linked via `reversal_of_tx_id`.
- `appendAuditLogStub` recursively redacts sensitive keys (`cardCode`, `pin`, `otp`, `password`, `secret`, `token`).

### 3.3 Idempotency & Transactional Outbox
- Mutating financial endpoints require a client-supplied `Idempotency-Key` header (`IdempotencyHeaderInterceptor`).
- `idempotency_keys` enforces uniqueness on `(actor_realm, actor_id, endpoint, idempotency_key)` and compares canonical SHA-256 request hashes so key reuse with a different payload is rejected rather than silently replayed.
- `outbox_events` rows are inserted inside the **same PostgreSQL transaction** as state changes and relayed asynchronously by `apps/worker`.

### 3.4 Multi-Realm Auth, RBAC & Tenant Isolation
- Four strictly isolated realms: `customer`, `merchant_staff`, `partner_staff`, `company_admin`.
- `RealmAuthGuard` blocks cross-realm access, validates role-to-realm membership, and requires `totpVerified === true` for all non-customer realms (`merchant_staff`, `partner_staff`, `company_admin`).
- `RolesGuard` enforces least-privilege permissions (`ROLE_PERMISSIONS` in `@gifty/config`). Read-only `company_auditor` is denied all mutating permissions.
- `apps/admin` adds defense-in-depth IP allowlisting via both Next.js middleware (`apps/admin/src/middleware.ts`) and NestJS `AdminIpAllowlistGuard`, behind Cloudflare WAF edge rules.
- Non-admin queries always filter by tenant/branch/shop from the authenticated `ActorContext`, never trusting tenant IDs from request bodies.

### 3.5 Two-Admin Maker-Checker (Solo Founder Pilot Rule)
- Sensitive admin actions (balance adjustments, deduction reversals, Redeem corrections, refunds, settlement approvals) flow through `approval_requests`.
- Even with a solo founder, **two distinct `company_admin` accounts** (requester and approver) are required.
- PostgreSQL enforces `CHECK (approved_by_admin_id IS NULL OR requested_by_admin_id <> approved_by_admin_id)` so self-approval is structurally impossible at the database layer.
- Phase 4 implements the workflow for card corrections; see [§7](#7-phase-4--company-admin--maker-checker-corrections).

### 3.6 Pilot Payment Rails (Stubbed Online vs Real Partner Cash)
- Online rails (`bank_card`, `syriatel_cash`, `mtn_cash`, `shamcash`) are implemented behind `PaymentProvider` using `StubPaymentProvider` (`ONLINE_PAYMENTS_MODE=stub`) for the pilot.
- Partner cash collection (`Redeem`) is the real pilot payment path (`PARTNER_CASH_ENABLED=true`). Live PSP/wallet adapters will be added only after accounts and credentials are provisioned.

## 4. Phase 1 Verification & Handoff to Phase 2

CI (`.github/workflows/ci.yml`) validates on every push and pull request:
1. Full Turborepo `build`, `typecheck`, `lint`, and Vitest `test` suite across all apps and packages.
2. Live Drizzle migration execution against PostgreSQL 16 plus SQL assertions proving:
   - `audit_logs` rejects `UPDATE`/`DELETE`,
   - `ledger_entries` rejects `UPDATE`/`DELETE`, and
   - `approval_requests` rejects self-approval (`requested_by_admin_id = approved_by_admin_id`).


## 5. Phase 2 — Customer Purchase & Partner Cash Flow

### 5.1 Flow
1. **Customer** signs in with a phone OTP (`/auth/otp/request`, `/auth/otp/verify`; delivery goes through `@gifty/sms` — `SMS_PROVIDER=stub` or the generic `http` gateway adapter, see [sms.md](./sms.md); the code is returned in the response only when `APP_ENV` is `local`/`testing` and (`SMS_PROVIDER=stub` or `OTP_EXPOSE_DEV_CODE=true`), and is never logged).
2. Customer picks a merchant gift card (`GET /catalog/merchants`) and creates an order (`POST /orders`, `Idempotency-Key`).
3. Customer pays either by **partner cash** (`POST /orders/:id/pay/partner-cash` → unique payment code + QR, state *Pending*) or via the **stub online provider** (`/pay/online`, simulate success/fail, plus a signed webhook).
4. **Partner staff** (partner realm, password + mandatory TOTP, scope from `user_roles`) look up the code and press **Redeem** (`POST /partner/payment-codes/:id/redeem`, `Idempotency-Key`).
5. `CardIssuanceService.confirmPaymentAndIssueCard` is the single issuance path (shared by Redeem and the payment webhook). In one transaction it flips the order `pending_payment → paid` (guarded UPDATE), issues the card, posts the balanced ledger transaction (debit `PARTNER_CASH_HELD:{partner}:{CCY}` or `PSP_CLEARING:{CCY}`; credit `GIFT_CARD_LIABILITY:{merchant}:{CCY}`), writes the audit row and enqueues the outbox event.
6. The worker relays the outbox event to Redis (`gifty:events:customer:{customerId}`) and queues a notification job; the API streams it to the customer over SSE (`GET /orders/:id/events`, owner-only) and the web app falls back to polling.

### 5.2 Guarantees
- **Idempotency**: `runIdempotent` stores the key and the response in the same DB transaction as the money movement. Replays return the stored response; a different payload under the same key returns `422 IDEMPOTENCY_KEY_REUSED`. Business rejections are stored too (audit rows commit).
- **Redeem race**: the payment code row is locked `FOR UPDATE`; N parallel presses produce exactly one `200`, the rest `409 ALREADY_REDEEMED`, one card and one ledger transaction (covered by an integration test). A DB unique index additionally guarantees one card per ledger reference.
- **Cash controls**: per-partner daily/total caps (day boundary in `Asia/Damascus`; a cap of `0` means “not configured” and blocks Redeem), suspended partner/shop blocked, expired/cancelled codes rejected, invalid lookups locked out after 10 per 15 minutes.
- **Card codes**: stored as HMAC lookup hash + AES-256-GCM envelope (key versioned) + last-4 mask; listed masked, revealed only via `POST /cards/:id/reveal` (rate-limited, audit-logged, `Cache-Control: no-store`).
- **Realm isolation**: sessions are opaque bearer tokens (HMAC-hashed at rest) bound to a realm; `@RequireRealm` + permission guards; the Phase 1 header stub is refused unless `AUTH_STUB_MODE=true` in `local`/`testing`.
- **Webhooks**: HMAC over the raw body, dedupe on `(provider, event_id)`, intent/amount/currency matching.

### 5.3 Web surfaces
`apps/web` and `apps/partner` talk to the API only through a same-origin BFF (Next route handlers): the API session token lives in an HttpOnly cookie, the proxy is allowlisted per surface, and state-changing calls check `Origin` and forward the idempotency key. Both surfaces are Arabic/RTL by default.

### 5.4 Local seed
`pnpm db:migrate && pnpm db:seed` creates one merchant (`demo-cafe`, fixed amounts 50,000 / 100,000 / 250,000 SYP), one partner (`demo-exchange`) with shop `DAMASCUS-01` and cash caps, a cashier with TOTP, and a customer phone. Credentials are printed by the seed command; it refuses to run outside `local`/`testing`.

### 5.5 Deferred
Business-parameter config tables, live PSP + reconciliation polling, browser (Playwright) e2e in CI (the e2e happy path runs at API level), receive/share-a-gift page, PDF/email receipts, partner new-code notifications, QR camera scanning (manual code entry), admin corrections (Phase 4), settlements, customer social login/2FA. (A vendor-neutral SMS adapter shipped in Phase 6; picking and testing a real vendor is still open.)

## 6. Phase 3 — Merchant Portal: Card Lookup & Deduct

### 6.1 Flow
1. **Merchant staff** (`merchant_staff` realm) sign in with email + password + mandatory TOTP (`POST /auth/merchant/login`, session TTL `MERCHANT_SESSION_TTL_HOURS`, default 12). Roles follow the Phase 1 RBAC: cashier and manager are pinned to one branch via `user_roles`; a merchant admin spans all branches and must pick one per deduct.
2. **Lookup** (`POST /merchant/cards/lookup`, `{ code }`): returns the balance of a card owned by the staff member's merchant. Unknown codes and other merchants' codes both return `{ state: 'invalid' }`, so a code can never be probed across tenants (the audit row records the real reason). Invalid lookups are rate-limited (10 per 15 minutes per staff member). Every lookup is audit-logged (`merchant.card.lookup`).
3. **Deduct** (`POST /merchant/cards/:id/deduct`, `Idempotency-Key`, `{ amountMinor, reference?, branchId? }`): partial use allowed, `0 < amount <= balance`. One transaction locks the card row `FOR UPDATE`, re-checks status/expiry/balance, updates the balance, inserts the immutable `card_deductions` row (receipt number `GR-########`, card, merchant, branch, cashier, amount, before/after balance, `spent_at`), posts the ledger transaction, writes the audit row and enqueues the `CARD_DEDUCTED` outbox event.
4. **Receipt** (`GET /merchant/deductions/:id`) is a printable page plus a plain-text download; `GET /merchant/deductions` lists the branch's deductions with today's total (admins see all branches); `GET /merchant/branches` feeds the admin branch picker.
5. The customer's *My cards* history shows the deduction (branch and receipt number) immediately.

### 6.2 Guarantees
- **Ledger**: each deduct posts a balanced double entry — debit `GIFT_CARD_LIABILITY:{merchant}:{CCY}` (liability falls), credit `MERCHANT_SETTLEMENT_PAYABLE:{merchant}:{CCY}` (GIFTY now owes the merchant). The deferred balance trigger and append-only triggers from Phase 1 apply; `card_deductions` is append-only too. Settlement of that payable is out of scope.
- **No overspend**: `gift_cards.balance_minor >= 0` CHECK, `chk_card_deductions_balance_math` (`before - amount = after`), `fully_used` implies balance 0, and the application check under the row lock. N parallel deducts of the same card produce exactly the affordable number of successes and a ledger that still balances (integration test).
- **Idempotency**: the key is stored with the response in the same transaction; a duplicate press or retry returns the original receipt without a second deduction. The web panel keeps one key per distinct attempt.
- **Tenant isolation / IDOR**: scope comes from `user_roles`, never the request. Cards, deductions and branches are queried with the merchant (and, for cashiers/managers, branch) in the WHERE clause and the card row is locked through that scoped query, so foreign IDs return `404`. Composite foreign keys `(card_id, merchant_id)` and `(branch_id, merchant_id)` make the database itself refuse cross-merchant rows. Customer, partner and company-admin tokens get `403` on `/merchant/*` and merchant tokens get `403` elsewhere.
- **Invariant checks**: `checkInvariants` additionally verifies card balance vs. deductions and deductions vs. ledger.

### 6.3 Web surface
`apps/merchant` mirrors the partner BFF: HttpOnly `gifty_merchant_session` cookie, per-surface proxy allowlist (`merchant/me|branches|deductions`, `merchant/cards/lookup`, `merchant/cards/:id/deduct`), Origin check, Arabic/RTL default. Pages: sign in / deduct, transactions, receipt (print CSS for 80 mm paper). The optional camera QR scan uses the browser `BarcodeDetector` where available; manual code entry always works.

### 6.4 Local seed
The Phase 2 seed also creates, for `demo-cafe`, two branches (`DAMASCUS-01`, `ALEPPO-01`), a cashier, a branch manager and a merchant admin (shared TOTP secret, printed by `pnpm db:seed`), and one issued 50,000 SYP card owned by the demo customer (`DEMK-2222-3333-4444`, local only).

### 6.5 Deferred
Admin corrections/reversals (Phase 4), settlements of the merchant payable, POS API, refunds, merchant staff management UI, branch reports, customer push notification for `CARD_DEDUCTED` (the outbox event is emitted), and browser e2e in CI (the flow is covered at API level; a recorded demo accompanies the PR).

## 7. Phase 4 — Company Admin & Maker-Checker Corrections

### 7.1 Admin realm
- **Login**: `POST /auth/admin/login` (email + password + mandatory TOTP, same lockout/replay protection as staff logins) sits behind `AdminIpAllowlistGuard`; every `/admin/*` route stacks the same guard with `RealmAuthGuard`, `RolesGuard`, `@RequireRealm('company_admin')`, `@RequireTotp()` and a per-route permission. Denied IPs are audited (`admin.ip_denied`). A `company_admin` role grant must not carry merchant/partner scope.
- **Sessions**: TTL `ADMIN_SESSION_TTL_HOURS` (default 8, max 24) and idle timeout `ADMIN_SESSION_IDLE_MINUTES` (default 30): `sessions.last_seen_at` is refreshed at most once a minute and an idle admin session is revoked on its next use.
- **Permissions** (Phase 1 RBAC): reads need `admin:dashboard:read`; the audit log `admin:audit:read`; ledger lines on card detail `admin:ledger:read`; raising a request `admin:approvals:request`; approving/rejecting `admin:approvals:decide` (operations, finance, super admin). Support can request but not decide; the auditor is read-only.
- **Dashboard** (`apps/admin`, port 3003): BFF with HttpOnly `SameSite=Strict` `gifty_admin_session` cookie, path allowlist, Origin/Fetch-Metadata check, client IP forwarded to the API; the Next middleware applies the IP allowlist to pages *and* `/api/bff|session`. Arabic/RTL default. Pages: overview (KPIs, outstanding liability, partner cash held, ledger health), approvals (filter by status, detail with before/after and ledger preview, approve/reject/withdraw), cards (search by full code — hashed lookup, rate-limited, audited, masked result — and card detail with redeem, deductions, corrections, ledger lines and request forms), customers (masked contacts), orders, audit log.

### 7.2 Correction types and ledger postings
All amounts are integer minor units in the card currency; every approval posts a **new** balanced transaction (`reference_type = 'gift_card'`, `reference_id = card`, `created_by = approver`), never edits an earlier one.

| Request (`action_type`) | Target | Rule | Ledger transaction |
| --- | --- | --- | --- |
| `balance_adjustment` credit | `gift_card` | new balance ≤ face value; card not voided | `card_balance_adjust`: Dr `CARD_BALANCE_ADJUSTMENTS:{CCY}` (expense) / Cr `GIFT_CARD_LIABILITY:{merchant}:{CCY}` |
| `balance_adjustment` debit | `gift_card` | amount ≤ balance; card not voided | `card_balance_adjust`: Dr liability / Cr `CARD_BALANCE_ADJUSTMENTS:{CCY}` |
| `deduction_reversal` | `card_deduction` | whole deduction, once per deduction | `card_deduct_reversal` (`reversal_of_tx_id` = the deduct tx): Dr `MERCHANT_SETTLEMENT_PAYABLE:{merchant}:{CCY}` / Cr liability |
| `redeem_void` | `partner_payment_code` | partner-cash order, code `paid`, card **unspent** (balance = face = cash collected), once | `card_redeem_void` (`reversal_of_tx_id` = the issue tx): Dr liability / Cr `PARTNER_CASH_HELD:{partner}:{CCY}`; card → `voided`, balance 0 |

Card status after a correction: 0 → `fully_used`, = face → `active`, otherwise `partially_used`; `blocked`/`expired` are kept. A `voided` card (`CHECK status <> 'voided' OR balance = 0`) is refused by merchant lookup/deduct (`CARD_BLOCKED`) and cannot be corrected further.

### 7.3 Workflow guarantees
- **Request** (`POST /admin/approvals`, `Idempotency-Key`): validated against the current card; stores the typed payload, a before snapshot, the after preview with the exact ledger lines, the reason (10–1000 chars) and the requester. At most one pending request per `(action_type, target)` (partial unique index).
- **Approve** (`POST /admin/approvals/:id/approve`, `Idempotency-Key`): one transaction locks the approval then the card (`FOR UPDATE`, fixed order), refuses the requester (`403 SELF_APPROVAL_FORBIDDEN`), refuses non-pending rows (`409 APPROVAL_NOT_PENDING`), re-validates on the locked rows and refuses a stale preview (`409 STALE_APPROVAL_REQUEST` if balance/status moved since the request). It then posts the ledger transaction, updates the card, inserts an immutable `card_balance_corrections` row (unique per approval, per reversed deduction and per voided payment code), marks the request approved with `executed_ledger_tx_id`, writes the audit row and enqueues `CARD_BALANCE_CORRECTED`. Concurrent approvals execute exactly once; a retried key replays the stored response.
- **Reject** (different admin, reason required) and **withdraw** (requester only) never touch the ledger.
- **Database backstops**: requester ≠ approver and requester ≠ rejecter are CHECK constraints; a decided request must carry consistent decision columns (approved ⇒ `executed_ledger_tx_id`); a trigger forbids deleting approval requests and any update once decided (and changes to the request's payload/reason/requester at any time); `card_balance_corrections` is append-only and its math (`before + delta = after ≥ 0`) is checked. Denials are stored in the idempotency row and audit-logged.
- **Invariants**: `checkInvariants` now checks `balance = face − deductions + Σ corrections` per card and that each correction's ledger transaction moves the card's liability by exactly its delta.
- The customer's card history lists executed corrections as `adjustment` entries.

### 7.4 Local seed
`pnpm db:seed` creates two company admins with separate TOTP secrets: `requester@admin.gifty.test` (operations) and `approver@admin.gifty.test` (finance), password `Admin#Local1234` (local only; printed by the seed). Each can approve the other's requests, never their own.

### 7.5 Deferred
Refunds and settlement approvals through maker-checker; partial deduction reversals; reverting the partner payment code/order status or excluding voided Redeems from partner reports (the void is visible in admin and in the ledger, and settlement works from the ledger); admin user/role management UI and TOTP enrolment flow; notifications to customers and approvers for `CARD_BALANCE_CORRECTED`; browser e2e in CI (covered at API level, recorded demo in the PR).

## 8. Phase 5 — Hardening & Launch Readiness (Syria server)

### 8.1 Production topology
Docker Compose project `gifty` under `deploy/` (see [deployment-syria.md](./deployment-syria.md)). nginx is the only published service (80/443): it terminates TLS, routes the four hostnames to the Next.js apps, overwrites `X-Forwarded-For`, rate-limits, and enforces the admin allowlist. The Next.js BFFs call the API over the internal `backend` network; Postgres, Redis, the API and worker metrics are never published. Images come from one multi-stage `docker/Dockerfile` (non-root, production dependencies only, Next.js standalone output) and are transferable as a tarball for servers that cannot reach registries. Staging stays on Vercel.

### 8.2 Runtime role and migrations
A one-shot `migrate` job runs as the owner role (`gifty_migrator`) and then applies least-privilege grants for the runtime role (`gifty_app`): no UPDATE/DELETE on ledger and audit tables, no DELETE on approval requests, no DDL. The API and worker only ever connect as `gifty_app`. The deployment guard refuses to boot an internet-facing environment (`staging`, `testing`, `production`) with weak or reused secrets, the owner DB role, stub auth, an open admin allowlist or non-https CORS origins.

### 8.3 Observability
API and worker expose `/health/live`, `/health/ready` and Prometheus `/metrics` (HTTP latency/status, outbox backlog and dead letters, queue failures, ledger reconciliation result) on internal networks. Logs are structured JSON (pino) with `x-correlation-id` propagated from the BFF to the API and worker. The `monitoring` profile ships Prometheus alert rules, Alertmanager (receiver stubs), Grafana (provisioned dashboard), Loki and Promtail.

### 8.4 Operations
`deploy/scripts/` contains encrypted Postgres backups with retention and off-host rsync, a restore script (scratch or replace-live), a weekly restore verification that re-checks ledger invariants (`deploy/scripts/sql/ledger-invariants.sql`), an optional Redis RDB copy, a provisioning CLI for production accounts (no seed data in production; credentials printed once; audit-logged) and `deploy.sh` (preflight, build, up, smoke, rollback). Runbooks are in `docs/runbooks/`.

### 8.5 Deferred
Real PSP and SMS/email providers (stubs by decision), Next.js CSP with nonces, upgrading zod 3 to 4 (accepted advisory, see [security.md](./security.md)), high availability and WAL archiving, customer OTP in production until an SMS provider exists.

## 9. Phase 7 — Settlements and Reports

### 9.1 Reports
Reporting days are Damascus calendar days (fixed UTC+3); `from`/`to` are inclusive `YYYY-MM-DD`, the end is capped at now, and a period is at most 366 days. Defaults to the last 30 days. All reads of one report run in a repeatable-read snapshot.
- Partner (`partner:reports:read`; shop managers are pinned to their shop, partner admins may filter by `shopId`): `GET /partner/reports/summary`, `/redemptions`, `/redemptions.csv`, `GET /partner/settlements`.
- Merchant (`merchant:reports:read`; branch managers are pinned to their branch): `GET /merchant/reports/summary`, `/receipts`, `/receipts.csv`, `GET /merchant/settlements`.
- Admin (`admin:settlements:read`): `GET /admin/reports/settlements` and `.csv`.
CSV exports are audited (`*.report.export`), capped at 5000 rows (`x-report-truncated` header) and neutralise spreadsheet formula injection.

Voided Redeems and reversed deductions are first-class state: orders and payment codes get status `voided`, reports show gross, voided and net, and a code that was voided can no longer be redeemed (`PAYMENT_CODE_VOIDED`).

### 9.2 Commission
`merchants.commission_bps` and `partners.commission_bps` (0 to 9999, default 0, set at provisioning with `--commission-bps`). Commission is `floor(gross * bps / 10000)` in minor units; net is gross minus commission and must be positive. A settlement freezes the rate and amounts when proposed.

### 9.3 Settlement workflow (maker-checker)
`settlements` plus `settlement_items` (one row per paid Redeem or per non-reversed deduction). Status: `proposed -> approved -> settled`, or `rejected` / `cancelled`.
1. `POST /admin/settlements` (permission `admin:settlements:request`) picks the items of a period. Preview first with `GET /admin/settlements/preview`. At most 1000 items per settlement.
2. A different admin approves (`admin:settlements:decide`; `SELF_APPROVAL_FORBIDDEN` for the requester, also enforced by DB constraint). Approval posts the first ledger transaction.
3. Finance confirms the cash movement with a payment reference (`admin:settlements:manage`), which posts the second ledger transaction.
The requester may withdraw a proposed settlement; the approver may reject it. Both release the items. A card correction (Redeem void or deduction reversal) of an item that sits in a live settlement is refused with `ITEM_IN_SETTLEMENT`; void-versus-propose races are serialized by a per-item advisory lock taken by DB triggers on both sides.

### 9.4 Ledger semantics
- `PARTNER_CASH_HELD` (Phase 2) balance equals paid Redeems not yet in an approved or settled settlement.
- `MERCHANT_SETTLEMENT_PAYABLE` balance equals non-reversed deductions not yet in an approved or settled settlement.
- Partner approve: Cr `PARTNER_CASH_HELD` gross; Dr `PARTNER_REMITTANCE_DUE` net; Dr `PARTNER_COMMISSION_EXPENSE` commission. Settle: Dr `COMPANY_CASH` net; Cr `PARTNER_REMITTANCE_DUE` net.
- Merchant approve: Dr `MERCHANT_SETTLEMENT_PAYABLE` gross; Cr `MERCHANT_PAYOUT_DUE` net; Cr `PLATFORM_COMMISSION_REVENUE` commission. Settle: Dr `MERCHANT_PAYOUT_DUE` net; Cr `COMPANY_CASH` net.
`deploy/scripts/sql/ledger-invariants.sql` (and the API reconciliation job) gained: void state mismatch, cash held vs unsettled Redeems, merchant payable vs unsettled deductions, settlement item totals and settlement-versus-ledger checks.

### 9.5 Migration
`0004_phase7_settlements_reports.sql` adds the enum values, tables, triggers and grants. Postgres cannot use a new enum value in the transaction that adds it, so `runMigrations` then runs `backfillVoidedRedeems`, which marks orders and codes of already-voided Redeems as `voided` (idempotent; runs automatically with `pnpm db:migrate` and the production `migrate` job).

### 9.6 Surfaces
Admin: **Settlements** (list, new with preview, detail with decision panel, report). Partner and Merchant: **Reports** (visible to shop/branch managers and admins). Customer and admin order pages show the voided state. All pages are Arabic RTL via next-intl.

### 9.7 Deferred
Real PSP and payout rails, partial or per-item settlement, automatic scheduling, multi-currency netting, browser e2e tests.

