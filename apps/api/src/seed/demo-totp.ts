import { totpCode } from '@gifty/domain';
import { demoStaffAccounts, otpauthUri, resolveFixedTotpSecret } from './demo-credentials';

/**
 * Prints the current 6-digit authenticator code for every seeded staff account, so local demos need no phone.
 * Uses the same secrets as `pnpm db:seed` (set SEED_FIXED_TOTP_SECRET the same way for both). Local/testing only.
 *
 * The `demo:totp` npm script builds `@gifty/domain` first so this works after `pnpm install` without a full monorepo build.
 */
function main(): void {
  const appEnv = process.env.APP_ENV ?? 'local';
  if (appEnv !== 'local' && appEnv !== 'testing') {
    console.error('demo:totp only runs when APP_ENV is local or testing');
    process.exit(1);
  }
  const wantUri = process.argv.includes('--uri');
  const filter = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
  const fixed = resolveFixedTotpSecret(process.env.SEED_FIXED_TOTP_SECRET);
  const now = Date.now();
  const remaining = 30 - (Math.floor(now / 1000) % 30);
  const accounts = demoStaffAccounts(fixed).filter((a) => !filter || a.email.includes(filter) || a.app === filter);
  if (accounts.length === 0) {
    console.error(`No demo staff account matches "${filter}"`);
    process.exit(1);
  }
  console.log(`Current codes (valid for about ${remaining}s):`);
  for (const account of accounts) {
    console.log(`  ${totpCode(account.totpSecret, now)}  ${account.email}  [${account.app}]`);
    if (wantUri) console.log(`      ${otpauthUri(account)}`);
  }
}

main();
