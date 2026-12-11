# SMS delivery (customer login OTP and notifications)

Customers sign in with a one-time code sent by SMS. The API (`/auth/otp/request`) and the worker (customer
notifications) both send through one provider interface, `@gifty/sms` ([`packages/sms`](../packages/sms)):

```ts
interface SmsProvider {
  sendOtp({ to, code, ttlSeconds, locale }): Promise<SmsSendResult>;
  sendTransactional({ to, text }): Promise<SmsSendResult>;
}
```

| `SMS_PROVIDER` | Behaviour | Use for |
| --- | --- | --- |
| `stub` (default) | Nothing is sent. Logs a masked number only, never the code or the text. For `APP_ENV=local`/`testing`, `devCode` is returned automatically. | local, CI, `APP_ENV=testing` pre-marketing |
| `http` | Generic HTTP gateway adapter, configured entirely by env (no vendor is hardcoded). | staging with a real gateway, production |

No SMS vendor has been chosen yet, so the `http` adapter is deliberately vendor-neutral. Most regional/Syrian gateways
accept "POST or GET a few named fields plus an API key", which is what it speaks. Switching vendor later is an env
change, not a code change. If a gateway needs a signed request, a SOAP envelope or a multi-step token exchange, add a
second provider next to `HttpSmsProvider` (one class implementing `SmsProvider`, plus a case in `createSmsProvider`).

## What Mahmmmoud needs from the SMS vendor

Ask the gateway (or the Syrian mobile operator reselling bulk SMS) for:

1. An account with **API access** (HTTP). Note the endpoint URL, HTTP method and the exact request field names.
2. An **API key / token** (or username and password) for that API.
3. **Arabic (Unicode/UCS-2) delivery** enabled. Arabic messages are limited to about 70 characters per segment; the
   default OTP text fits in two segments. Some gateways need a flag such as `type=unicode` (use `SMS_HTTP_EXTRA_FIELDS`).
4. A registered **sender ID** (alphanumeric name such as `GIFTY`) if the operator requires one; otherwise a numeric
   sender is assigned. Registration can take days, so ask early.
5. **Delivery to Syrian numbers** (+963 9XX XXX XXX) from the server's location. Confirm the gateway is reachable from the
   Syria-based server (outbound HTTPS, port 443). Test with `curl` from the server before configuring GIFTY.
6. Pricing and a credit alert, since OTP traffic is a cost target for abuse (see "Abuse controls").

## Secrets and settings to add on the server

Add to `deploy/.env.production` (mode 0600). Secrets are marked; everything else is plain configuration.

| Variable | Required | Notes |
| --- | --- | --- |
| `SMS_PROVIDER` | yes | `http` to go live. |
| `SMS_HTTP_URL` | yes | Gateway endpoint. Must be `https://` (plain `http://` only for `APP_ENV=local/testing` or with `SMS_HTTP_ALLOW_INSECURE=true`). |
| `SMS_HTTP_API_KEY` | yes (unless `SMS_HTTP_AUTH=none`) | **Secret.** For `SMS_HTTP_AUTH=basic` use `username:password`. |
| `SMS_SENDER_ID` | if the gateway needs one | Sent in the field named by `SMS_HTTP_FIELD_SENDER`. |
| `SMS_HTTP_AUTH` | no (`bearer`) | `bearer` (`Authorization: Bearer key`), `basic`, `header` (custom header name in `SMS_HTTP_AUTH_NAME`, default `X-API-Key`), `query`, `body` (key sent as parameter `SMS_HTTP_AUTH_NAME`, default `api_key`), `none`. |
| `SMS_HTTP_METHOD` | no (`POST`) | `GET` puts all fields in the query string. |
| `SMS_HTTP_BODY_FORMAT` | no (`json`) | `json` or `form` (`application/x-www-form-urlencoded`). |
| `SMS_HTTP_FIELD_TO` / `_MESSAGE` / `_SENDER` / `_REFERENCE` | no | Field names (`to`, `message`, `from`; reference is omitted unless set). |
| `SMS_HTTP_TO_FORMAT` | no (`digits`) | `digits` = `963933123456`, `e164` = `+963933123456`, `local` = `0933123456`. |
| `SMS_HTTP_EXTRA_FIELDS` | no | Fixed extra fields, comma separated: `type=unicode,priority=high`. |
| `SMS_HTTP_SUCCESS_REGEX` | no | When set, a 2xx response only counts as sent if the body matches (for gateways that answer 200 with an error body). |
| `SMS_HTTP_RESPONSE_ID_FIELD` | no | JSON path (`data.id`) of the gateway message id; logged for support tickets. |
| `SMS_HTTP_TIMEOUT_MS` | no (`8000`) | |
| `SMS_OTP_TEMPLATE_AR` / `_EN` | no | Override the message text. Must contain `{code}`; `{minutes}` is available. Default Arabic: `رمز التحقق الخاص بك في GIFTY هو {code}. صالح لمدة {minutes} دقائق. لا تشاركه مع أحد.` |
| `SMS_DEFAULT_LOCALE` | no (`ar`) | Customers can send `locale` in the request body. |

The env file is read by the shell: wrap any value containing spaces or `& | ; ( ) "` in single quotes, for example
`SMS_HTTP_SUCCESS_REGEX='"status":"ok"'` or `SMS_OTP_TEMPLATE_AR='رمز GIFTY: {code}'`.

Example: a gateway documented as `POST https://api.gateway.sy/v1/messages` with header `Authorization: Bearer <token>` and
JSON `{ "to": "9639...", "text": "...", "sender": "GIFTY" }`:

```bash
SMS_PROVIDER=http
SMS_HTTP_URL=https://api.gateway.sy/v1/messages
SMS_HTTP_API_KEY=<token>
SMS_SENDER_ID=GIFTY
SMS_HTTP_FIELD_MESSAGE=text
SMS_HTTP_FIELD_SENDER=sender
```

## Switching from stub to real SMS

1. Fill in the variables above in `deploy/.env.production`. For `APP_ENV=production` set `OTP_EXPOSE_DEV_CODE=false`
   (the API refuses to start otherwise). On the pre-marketing `APP_ENV=testing` server you may keep
   `OTP_EXPOSE_DEV_CODE=true` while testing with a real gateway, so testers can still sign in if SMS is slow; turn it off
   before inviting real customers.
2. `deploy/scripts/deploy.sh preflight` checks the SMS settings (URL, key, https).
3. `deploy/scripts/deploy.sh up`. When `SMS_PROVIDER=http`, `deploy.sh` automatically adds
   [`docker-compose.sms-egress.yml`](../deploy/docker-compose.sms-egress.yml): the `api` and `worker` containers (and only
   those) join an extra `egress` network so they can reach the gateway. The `backend` network stays internal. If the
   server's firewall restricts outbound traffic, allow outbound TCP 443 to the gateway host.
4. Smoke test from a phone: request a code on the customer site, confirm the SMS arrives and signing in works. Check
   `docker compose logs api | grep -i sms`: you should see `SMS accepted by gateway` with a masked number and no code.
5. Roll back by setting `SMS_PROVIDER=stub` (and `APP_ENV=testing` + `OTP_EXPOSE_DEV_CODE=true` for testers), then `up`.

If a gateway call fails, the customer sees `503 SMS_DELIVERY_FAILED`, the pending code is invalidated, the resend
cooldown is released and they can retry immediately. Provider errors are logged with the HTTP status and a sanitised
snippet (digit runs replaced), never the request body.

## Abuse controls and logging

OTP traffic costs money and is a classic abuse target (SMS pumping). Limits on `POST /auth/otp/request`
(counted in Redis; nginx adds a per-IP limit on top):

| Limit | Default | Setting |
| --- | --- | --- |
| Per IP | 20 per hour | fixed |
| Per phone number | 3 per 10 minutes | fixed |
| Per phone number per day | 10 | `SMS_OTP_DAILY_LIMIT_PER_DESTINATION` (0 = off) |
| Resend cooldown per phone number | 60 seconds | `SMS_OTP_RESEND_COOLDOWN_SECONDS` (0 = off) |
| All customers, per hour | 300 | `SMS_OTP_GLOBAL_HOURLY_LIMIT` (0 = off) |

Only valid Syrian mobile numbers (`+9639XXXXXXXX`; `09...`, `009639...`, `9639...` are normalised) are accepted, so the
API cannot be used to send texts abroad. Raise the global hourly limit before a marketing push; it exists to cap the
cost of an attack. Verification attempts are limited separately (15 per 15 minutes per number, plus a per-code attempt
lock).

Logging: the code is stored only as an HMAC (`OTP_HMAC_SECRET`), the stub and HTTP providers log only a masked number
(`+96393****56`), and `devCode` is returned only in `local`/`testing` (automatically for stub SMS, or when `OTP_EXPOSE_DEV_CODE=true`), which is impossible in production. Email
OTP is not available while a live SMS provider is configured (no email provider yet).

## Customer notifications

The worker sends the existing `card_issued` and `order_expired` notifications over the same provider (looking up the
customer's phone by id; job payloads carry no phone number or code). With the stub provider these jobs only log.
Transient gateway failures (network, 429, 5xx) are retried by BullMQ with backoff; permanent rejections (4xx) are not.
Texts live in [`templates.ts`](../packages/sms/src/templates.ts).

## Testing

- Unit tests: [`packages/sms/src/__tests__/sms.test.ts`](../packages/sms/src/__tests__/sms.test.ts) (config, provider
  selection, request building for each auth style, error classification, log hygiene).
- API tests run the real HTTP provider against a local fake gateway
  ([`sms-otp.integration.test.ts`](../apps/api/src/__tests__/sms-otp.integration.test.ts)); the stub path used by CI and
  `APP_ENV=testing` is covered by `sms-stub.integration.test.ts`. `MemorySmsProvider` is exported for other tests.
