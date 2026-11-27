# Secret rotation

Edit `deploy/.env.production` (mode 600), then `deploy/scripts/deploy.sh up` (restarts affected services). Generate values
with `deploy/scripts/gen-secrets.sh`. Take a backup first.

| Secret | Effect of rotating | Procedure |
| --- | --- | --- |
| `SESSION_HMAC_SECRET` | All sessions invalid: everyone signs in again | Safe any time. Do it after any suspected compromise. |
| `OTP_HMAC_SECRET` | Pending OTPs invalid | Safe any time. |
| `PAYMENT_WEBHOOK_SECRET` | Webhook signatures change | Update the PSP side at the same time (stub today). |
| `POSTGRES_PASSWORD` (`gifty_migrator`) | Used by migrate and backups | `ALTER ROLE gifty_migrator PASSWORD '<new>'` in Postgres, then update the env file. |
| `GIFTY_APP_PASSWORD` (`gifty_app`) | Runtime DB access | `ALTER ROLE gifty_app PASSWORD '<new>'`, update the env file, restart api and worker. |
| `REDIS_PASSWORD` | Redis auth | Update env, `docker compose ... up -d --force-recreate redis api worker`. Counters and queues may reset. |
| `TOTP_ENCRYPTION_KEY` | Encrypts stored TOTP secrets | **Not a simple swap.** Existing staff TOTP secrets are encrypted with the old key. Re-provision all staff with `provision ... --reset` after changing it (they get new passwords and TOTP secrets). |
| `CARD_CODE_HMAC_PEPPER` | Lookup hash of card codes | **Do not rotate.** Every issued card becomes unverifiable. Only rotate with a written data migration. |
| `CARD_CODE_ENCRYPTION_KEY` | Encrypts stored card codes | **Do not rotate.** Every issued card becomes unreadable. Only rotate with a written re-encryption migration. |
| `GRAFANA_ADMIN_PASSWORD` | Grafana login | Update env, recreate grafana (or change in the UI). |
| `backup.pass` | Backup encryption | New backups use the new passphrase; keep the old one for older backups until they expire. |
| TLS key | Certificate | Reissue, replace `fullchain.pem`/`privkey.pem`, `nginx -s reload`. |
| Admin or staff password/TOTP | Individual access | `deploy.sh provision <role> ... --reset` prints new credentials once. |

After rotating anything: `deploy/scripts/deploy.sh smoke`, and note the date in your private log. If a secret leaked publicly
(repository, chat, screenshot), treat it as compromised and rotate immediately, then follow
[incident-response.md](./incident-response.md).
