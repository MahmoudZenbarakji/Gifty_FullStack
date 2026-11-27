import { createDatabase } from '@gifty/db';
import { loadAppConfig } from '../config/app-config';
import { SEED_DEFAULTS, seedDatabase } from './seed';

async function main(): Promise<void> {
  const config = loadAppConfig();
  const handle = createDatabase(config.env.DATABASE_URL);
  try {
    const result = await seedDatabase({
      db: handle.db,
      totpEncryptionKey: config.secrets.totpEncryptionKey,
      appEnv: config.env.APP_ENV,
      cardSecrets: { pepper: config.secrets.cardCodePepper, keyring: config.secrets.cardCodeKeyring },
    });
    console.log('Seed complete (local development credentials):');
    console.log(`  customer phone : ${SEED_DEFAULTS.customerPhone} (the dev OTP is shown on the sign-in screen)`);
    console.log(`  partner cashier: ${SEED_DEFAULTS.cashierEmail} / ${SEED_DEFAULTS.cashierPassword}`);
    console.log(`  partner TOTP   : ${SEED_DEFAULTS.cashierTotpSecret} (add to an authenticator app)`);
    console.log(`  merchant cashier: ${SEED_DEFAULTS.merchantCashierEmail} / ${SEED_DEFAULTS.merchantPassword} (branch ${SEED_DEFAULTS.merchantBranchCode})`);
    console.log(`  merchant manager: ${SEED_DEFAULTS.merchantManagerEmail} / ${SEED_DEFAULTS.merchantPassword}`);
    console.log(`  merchant admin  : ${SEED_DEFAULTS.merchantAdminEmail} / ${SEED_DEFAULTS.merchantPassword} (all branches)`);
    console.log(`  merchant TOTP   : ${SEED_DEFAULTS.merchantTotpSecret} (add to an authenticator app)`);
    console.log(`  demo card code  : ${SEED_DEFAULTS.demoCardCode} (Demo Cafe, 50,000 SYP, owned by the demo customer)`);
    console.log(`  admin requester : ${SEED_DEFAULTS.adminRequesterEmail} / ${SEED_DEFAULTS.adminPassword} (TOTP ${SEED_DEFAULTS.adminRequesterTotpSecret})`);
    console.log(`  admin approver  : ${SEED_DEFAULTS.adminApproverEmail} / ${SEED_DEFAULTS.adminPassword} (TOTP ${SEED_DEFAULTS.adminApproverTotpSecret})`);
    console.log(`  ids            : merchant=${result.merchantId} partner=${result.partnerId} shop=${result.shopId}`);
  } finally {
    await handle.pool.end();
  }
}

main().catch((error) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
