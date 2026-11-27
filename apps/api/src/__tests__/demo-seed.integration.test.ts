import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totpCode } from '@gifty/domain';
import { demoStaffAccounts, DEMO_CUSTOMERS, otpauthUri, resolveFixedTotpSecret } from '../seed/demo-credentials';
import { seedDatabase } from '../seed/seed';
import { startHarness, type Harness } from './harness';

describe('demo credentials helpers', () => {
  it('accepts only a well-formed base32 fixed TOTP secret', () => {
    expect(resolveFixedTotpSecret(undefined)).toBeUndefined();
    expect(resolveFixedTotpSecret('  ')).toBeUndefined();
    expect(resolveFixedTotpSecret('jbsw y3dp ehpk 3pxp')).toBe('JBSWY3DPEHPK3PXP');
    expect(() => resolveFixedTotpSecret('short')).toThrow(/base32/);
    expect(() => resolveFixedTotpSecret('0123456789012345')).toThrow(/base32/);
  });

  it('applies a fixed secret to every staff account and builds an otpauth URI', () => {
    const accounts = demoStaffAccounts('JBSWY3DPEHPK3PXP');
    expect(accounts.every((account) => account.totpSecret === 'JBSWY3DPEHPK3PXP')).toBe(true);
    expect(otpauthUri(accounts[0]!)).toMatch(/^otpauth:\/\/totp\/.+secret=JBSWY3DPEHPK3PXP.+digits=6&period=30$/);
  });
});

describe.skipIf(!process.env.DATABASE_URL)('rich demo seed', () => {
  let h: Harness;
  const seedInput = () => ({
    db: h.db.db,
    totpEncryptionKey: h.config.secrets.totpEncryptionKey,
    appEnv: 'local',
    cardSecrets: { pepper: h.config.secrets.cardCodePepper, keyring: h.config.secrets.cardCodeKeyring },
    demoData: true,
  });
  const count = async (table: string): Promise<number> => {
    const result = await h.db.db.execute(sql.raw(`select count(*)::int as n from ${table}`));
    return Number(result.rows[0]?.n);
  };

  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(async () => {
    await h?.stop();
  });

  it('is idempotent and keeps the ledger balanced', async () => {
    const first = await seedDatabase(seedInput());
    expect(first.demo?.merchants).toBeGreaterThanOrEqual(6);
    const tables = ['merchants', 'gift_cards', 'orders', 'card_deductions', 'ledger_entries', 'partner_payment_codes'];
    const before = await Promise.all(tables.map(count));
    expect(before.every((n) => n > 0)).toBe(true);
    await seedDatabase(seedInput());
    expect(await Promise.all(tables.map(count))).toEqual(before);

    const imbalance = await h.db.db.execute(
      sql`select transaction_id from ledger_entries group by transaction_id
          having sum(case when direction = 'debit' then amount_minor else -amount_minor end) <> 0`,
    );
    expect(imbalance.rows).toHaveLength(0);
  });

  it('lets every documented demo customer sign in with the stub OTP', async () => {
    for (const customer of DEMO_CUSTOMERS) {
      const login = await h.customerLogin(customer.phone);
      expect(login.token.length).toBeGreaterThan(20);
    }
  });

  it('lets every documented demo staff account sign in with its documented TOTP secret', async () => {
    for (const account of demoStaffAccounts()) {
      const login =
        account.app === 'admin'
          ? await h.adminLogin(account.email, account.password, account.totpSecret)
          : account.app === 'merchant'
            ? await h.merchantLogin(account.email, account.password, account.totpSecret)
            : await h.partnerLogin(account.email, account.password, account.totpSecret);
      expect(login.status, `${account.app} ${account.email}`).toBe(200);
    }
    expect(totpCode('JBSWY3DPEHPK3PXP')).toMatch(/^\d{6}$/);
  });

  it('refuses to seed outside local/testing', async () => {
    await expect(seedDatabase({ ...seedInput(), appEnv: 'production' })).rejects.toThrow(/only allowed/);
  });
});
