import { createDatabase } from '@gifty/db';
import { loadAppConfig } from '../config/app-config';
import { DEMO_CUSTOMERS, demoStaffAccounts, resolveFixedTotpSecret } from './demo-credentials';
import { SEED_DEFAULTS, seedDatabase } from './seed';

async function main(): Promise<void> {
  const config = loadAppConfig();
  const fixedTotpSecret = resolveFixedTotpSecret(process.env.SEED_FIXED_TOTP_SECRET);
  const handle = createDatabase(config.env.DATABASE_URL);
  try {
    const result = await seedDatabase({
      db: handle.db,
      totpEncryptionKey: config.secrets.totpEncryptionKey,
      appEnv: config.env.APP_ENV,
      cardSecrets: { pepper: config.secrets.cardCodePepper, keyring: config.secrets.cardCodeKeyring },
      demoData: true,
      fixedTotpSecret,
    });

    console.log('Seed complete. Local demo credentials (public, never use outside local/testing):\n');
    console.log('Customers (web http://localhost:3000): sign in with the phone, the 6-digit code is shown on the sign-in screen');
    for (const customer of DEMO_CUSTOMERS) {
      console.log(`  ${customer.phone}  ${customer.nameEn}: ${customer.story}`);
    }

    console.log('\nStaff (password + authenticator code):');
    for (const account of demoStaffAccounts(fixedTotpSecret)) {
      console.log(`  [${account.app} ${account.appUrl}] ${account.email} / ${account.password}  (${account.role}; ${account.scope})`);
      console.log(`      TOTP secret ${account.totpSecret}`);
    }
    console.log(
      fixedTotpSecret
        ? `\nSEED_FIXED_TOTP_SECRET is set: every staff account uses ${fixedTotpSecret}.`
        : '\nTip: set SEED_FIXED_TOTP_SECRET=<base32> before seeding to use one authenticator entry for all staff accounts.',
    );
    console.log('Current codes without an authenticator app: pnpm --silent demo:totp   (otpauth URIs: pnpm --silent demo:totp --uri)');

    console.log('\nCards (merchant deduct; codes can also be revealed under My cards):');
    console.log(`  ${SEED_DEFAULTS.demoCardCode}  Demo Cafe, 50,000 SYP, owned by ${SEED_DEFAULTS.customerPhone}`);
    console.log(`Pending cash codes (partner Redeem): ${SEED_DEFAULTS.pendingCashCodeOmar} (Omar, Cham Books 75,000 SYP), ${SEED_DEFAULTS.pendingCashCodeDemo} (Demo Customer, Yasmin 100,000 SYP)`);
    if (result.demo) {
      console.log(
        `Demo set: ${result.demo.merchants} merchants, ${result.demo.customers} customers, +${result.demo.cardsIssued} cards, +${result.demo.ordersCreated} orders, +${result.demo.deductions} deductions this run (re-running adds nothing).`,
      );
    }
    console.log(`ids: merchant=${result.merchantId} partner=${result.partnerId} shop=${result.shopId}`);
  } finally {
    await handle.pool.end();
  }
}

main().catch((error) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
