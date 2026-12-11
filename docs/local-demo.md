# Local demo guide

Everything on this page is **public demo data for local development and testing only**. The seed refuses to run unless
`APP_ENV` is `local` or `testing`, and none of these credentials exist in staging or production.

## 1. Start the stack

```bash
cp .env.example .env            # first time only
docker compose up -d            # Postgres 16 + Redis 7 (or run your own)
pnpm install
pnpm build                      # workspace packages export `dist/`; needed before db:seed and `pnpm dev`
pnpm db:migrate
pnpm db:seed                    # prints every login below; safe to re-run
pnpm dev                        # api :4000, web :3000, merchant :3001, partner :3002, admin :3003
```

`pnpm db:seed` is idempotent: running it again adds nothing and keeps the ledger balanced.
`pnpm demo:totp` builds `@gifty/domain` on its own first, so it works after `pnpm install` without a full monorepo build.
Leave `TOTP_ENCRYPTION_KEY` unset locally (or keep the same value you used when seeding). A key that does not match the seed makes staff login fail with **401 Invalid credentials** — never skip TOTP.

## 2. What the seed creates

| Area | Content |
| --- | --- |
| Merchants (6) | Demo Cafe (cafe, teal), Yasmin Sweets (sweets, rose), Cham Books (books, blue), Aleppo Atelier (fashion, gold), Souq Tech (electronics, blue), Bab Sharqi Grill (restaurants, red). Arabic and English names, a category, a brand color (drives the placeholder cover art), branches in Damascus, Aleppo and Homs, and SYP products with fixed denominations. |
| Customers (4) | See section 3. |
| Cards (10) | `DEMK-2222-3333-4444` (Demo Cafe, 50,000 SYP, full balance, untouched) plus nine more: untouched, partly used, fully used and expired, with realistic deduction history and receipts. |
| Partners (2) | Demo Exchange (`commission_bps` 200, Midan shop) and Cham Exchange (`commission_bps` 150, Aleppo and Homs shops). |
| Orders | Paid online and partner-cash orders, a pending cash order with a payment code, a pending order with no payment chosen and an expired order. |
| Admin | The original requester and approver (maker-checker). |

Cards and orders are back-dated so history, balances and reports look lived-in. All ledger postings use the real
double-entry patterns, so `deploy/scripts/sql/ledger-invariants.sql` stays clean after seeding.

## 3. Customer sign-in (no SMS)

Customers sign in with a phone number and a one-time code. In local/testing mode with `SMS_PROVIDER=stub`, the API
**always** returns the code in the `devCode` field of the OTP request response (even if `OTP_EXPOSE_DEV_CODE` was left
`false`). Set `OTP_EXPOSE_DEV_CODE=true` as well when you use a live HTTP SMS gateway but still want the UI to show the
code. The customer web app shows the 6 digits on the **verify** step (large `devCode`, Fill / Copy buttons). When
`APP_ENV` (or `NEXT_PUBLIC_APP_ENV`) is `local` or `testing` it also offers the demo phone numbers as one-tap chips.

Required local `.env` lines (copy from `.env.example` if unsure):

```bash
APP_ENV=local
SMS_PROVIDER=stub
OTP_EXPOSE_DEV_CODE=true
NEXT_PUBLIC_APP_ENV=local
```

| Phone | Name | What you will see |
| --- | --- | --- |
| `0911111111` (`+963911111111`) | Demo Customer | `DEMK-2222-3333-4444`, a partly used Demo Cafe card and a pending cash order (`SEEDM-CASH8`). |
| `0922222222` (`+963922222222`) | Layla Haddad | Yasmin Sweets and Cham Books cards: untouched, partly used and fully used. |
| `0933333333` (`+963933333333`) | Omar Khoury (English) | No cards; a pending cash order (`SEEDK-CASH7`), a pending order without payment and an expired order. |
| `0944444444` (`+963944444444`) | Nour Al-Masri | Cards at several merchants, including an expired card. |

Without the web app, fetch the code yourself:

```bash
curl -s localhost:4000/auth/otp/request -H 'content-type: application/json' \
  -d '{"channel":"sms","destination":"+963911111111"}'
# {"status":"sent","deliveryMode":"stub","expiresInSeconds":300,"devCode":"123456"}
```

The API refuses to start with `OTP_EXPOSE_DEV_CODE=true` outside local/testing, and the web app never shows demo
chips in other environments. Production authentication is unchanged.

## 4. Staff sign-in (password + TOTP)

Merchant, partner and admin accounts always need a password **and** a 6-digit authenticator code (RFC 6238: SHA-1,
6 digits, 30 s). TOTP is never skipped, in any environment. The demo accounts just have known, documented secrets.

| App | URL | Email | Password | TOTP secret (base32) |
| --- | --- | --- | --- | --- |
| Merchant | http://localhost:3001 | `admin@demo-cafe.gifty.test` | `Merchant#Local1234` | `KRSXG5CTMVRXEZLU` |
| Merchant | http://localhost:3001 | `manager@demo-cafe.gifty.test` | `Merchant#Local1234` | `KRSXG5CTMVRXEZLU` |
| Merchant | http://localhost:3001 | `cashier@demo-cafe.gifty.test` | `Merchant#Local1234` | `KRSXG5CTMVRXEZLU` |
| Merchant | http://localhost:3001 | `admin@yasmin-sweets.gifty.test` | `Merchant#Local1234` | `KRSXG5CTMVRXEZLU` |
| Merchant | http://localhost:3001 | `cashier@yasmin-sweets.gifty.test` | `Merchant#Local1234` | `KRSXG5CTMVRXEZLU` |
| Partner | http://localhost:3002 | `admin@demo-exchange.gifty.test` | `Cashier#Local1234` | `JBSWY3DPEHPK3PXP` |
| Partner | http://localhost:3002 | `cashier@demo-exchange.gifty.test` | `Cashier#Local1234` | `JBSWY3DPEHPK3PXP` |
| Partner | http://localhost:3002 | `admin@cham-exchange.gifty.test` | `Cashier#Local1234` | `JBSWY3DPEHPK3PXP` |
| Partner | http://localhost:3002 | `cashier@cham-exchange.gifty.test` | `Cashier#Local1234` | `JBSWY3DPEHPK3PXP` |
| Admin (requester) | http://localhost:3003 | `requester@admin.gifty.test` | `Admin#Local1234` | `MFRGGZDFMZTWQ2LK` |
| Admin (approver) | http://localhost:3003 | `approver@admin.gifty.test` | `Admin#Local1234` | `ONSWG4TFOQYTEMZU` |

The admin app also checks `ADMIN_IP_ALLOWLIST` (localhost by default).

### Getting the 6-digit code

```bash
pnpm --silent demo:totp                          # current code for every demo account
pnpm --silent demo:totp admin                    # only one app (merchant | partner | admin) or one email
pnpm --silent demo:totp requester@admin.gifty.test --uri   # also print the otpauth:// URI for an authenticator app
oathtool --totp -b KRSXG5CTMVRXEZLU              # alternative with oathtool
```

Add the secret to any authenticator app (Google Authenticator, Aegis, 1Password) once and it works for every account
that shares it.

### One secret for everyone (local seed only)

Set `SEED_FIXED_TOTP_SECRET` (base32, at least 16 characters, letters A-Z and digits 2-7) before seeding to give every
demo staff account the same secret, so a single authenticator entry covers all of them:

```bash
SEED_FIXED_TOTP_SECRET=JBSWY3DPEHPK3PXP pnpm db:seed
SEED_FIXED_TOTP_SECRET=JBSWY3DPEHPK3PXP pnpm --silent demo:totp
```

The variable is only read by the seed script, which refuses to run outside local/testing. It has no effect on the
running API.

## 5. Things to try

1. **Customer buys with cash.** Sign in as Layla (`0922222222`), open *Cham Books*, choose an amount, *Continue to
   payment*, then *Pay in cash at a partner shop*. Show the code to the partner cashier (`cashier@cham-exchange.gifty.test`,
   *Redeem*). The order page updates live and the card appears under *My cards*.
2. **Redeem a seeded cash code.** In the partner app redeem `SEEDK-CASH7` (Omar, 75,000 SYP) or `SEEDM-CASH8` (Demo
   Customer, 100,000 SYP).
3. **Merchant deducts.** In the merchant app sign in as `cashier@demo-cafe.gifty.test`, look up `DEMK-2222-3333-4444`
   and deduct an amount. The customer's card detail shows it in history.
4. **Admin maker-checker.** Create a correction as `requester@admin.gifty.test`, approve it as
   `approver@admin.gifty.test`.
5. **Settlements.** Partners carry `commission_bps` (Demo Exchange 2%, Cham Exchange 1.5%) and merchants have
   commission set, so settlement reports have meaningful numbers.

## 6. Resetting

Delete the database volume (or drop and recreate `gifty_local`), then run `pnpm db:migrate && pnpm db:seed` again.
