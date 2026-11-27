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
    });
    console.log('Seed complete (local development credentials):');
    console.log(`  customer phone : ${SEED_DEFAULTS.customerPhone} (the dev OTP is shown on the sign-in screen)`);
    console.log(`  partner cashier: ${SEED_DEFAULTS.cashierEmail} / ${SEED_DEFAULTS.cashierPassword}`);
    console.log(`  partner TOTP   : ${SEED_DEFAULTS.cashierTotpSecret} (add to an authenticator app)`);
    console.log(`  ids            : merchant=${result.merchantId} partner=${result.partnerId} shop=${result.shopId}`);
  } finally {
    await handle.pool.end();
  }
}

main().catch((error) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
