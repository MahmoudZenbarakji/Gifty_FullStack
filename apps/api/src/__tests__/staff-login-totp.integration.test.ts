import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encryptString, parseHexKey, totpCode } from '@gifty/domain';
import { users } from '@gifty/db';
import { SEED_DEFAULTS } from '../seed/seed-defaults';
import { startHarness, type Harness } from './harness';

/**
 * Staff password+TOTP login: success for a seeded realm account, and crypto/key failures must be 401
 * (never HTTP 500 after a correct password).
 */
describe.skipIf(!process.env.DATABASE_URL)('staff TOTP login', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(async () => {
    await h?.stop();
  });

  it('signs a seeded partner staff account in with password + TOTP', async () => {
    const login = await h.partnerLogin(
      SEED_DEFAULTS.cashierEmail,
      SEED_DEFAULTS.cashierPassword,
      SEED_DEFAULTS.cashierTotpSecret,
    );
    expect(login.status).toBe(200);
    expect(login.body.token).toEqual(expect.any(String));
    expect(login.body.user).toMatchObject({
      realm: 'partner_staff',
      role: 'partner_cashier',
      partnerId: h.seed.partnerId,
      shopId: h.seed.shopId,
    });
  });

  it('returns 401 (not 500) when the stored TOTP secret cannot be decrypted', async () => {
    const staff = await h.createMerchantStaff({
      merchantId: h.seed.merchantId,
      branchId: h.seed.branchId,
    });
    const foreignKey = parseHexKey(
      'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
      'FOREIGN_TOTP_KEY',
    );
    await h.db.db
      .update(users)
      .set({ totpSecretEncrypted: encryptString(foreignKey, 1, staff.totpSecret) })
      .where(eq(users.id, staff.userId));

    const res = await h.api('POST', '/auth/merchant/login', {
      body: {
        email: staff.email,
        password: staff.password,
        totpCode: totpCode(staff.totpSecret),
      },
    });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('returns 401 (not 500) when TOTP_ENCRYPTION_KEY is not valid hex at unwrap time', async () => {
    const staff = await h.createMerchantStaff({
      merchantId: h.seed.merchantId,
      branchId: h.seed.branchId,
    });
    const previous = h.config.secrets.totpEncryptionKey;
    // Mutate the live config the AuthService already holds (same object reference).
    (h.config.secrets as { totpEncryptionKey: string }).totpEncryptionKey = 'not-64-hex-chars';
    try {
      const res = await h.merchantLogin(staff.email, staff.password, staff.totpSecret);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
    } finally {
      (h.config.secrets as { totpEncryptionKey: string }).totpEncryptionKey = previous;
    }
  });
});
