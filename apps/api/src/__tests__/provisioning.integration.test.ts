import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs } from '@gifty/db';
import {
  provisionAdmin,
  provisionMerchant,
  provisionMerchantStaff,
  provisionPartner,
  provisionPartnerStaff,
  provisionProduct,
} from '../provision/provision';
import { startHarness, type Harness } from './harness';

describe.skipIf(!process.env.DATABASE_URL)('production provisioning', () => {
  let h: Harness;
  const suffix = Math.random().toString(36).slice(2, 8);
  const ctx = () => ({
    db: h.db.db,
    totpEncryptionKey: h.config.secrets.totpEncryptionKey,
    operator: 'vitest',
  });

  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(async () => {
    await h?.stop();
  });

  it('issues an admin that can sign in, refuses duplicates and rotates on --reset', async () => {
    const email = `root-${suffix}@admin.example.org`;
    const first = await provisionAdmin(ctx(), { email, name: 'Root', role: 'company_super_admin' });
    expect(first.created).toBe(true);
    expect(first.password.length).toBeGreaterThanOrEqual(20);
    expect(first.otpauthUri).toContain(first.totpSecret);

    const login = await h.adminLogin(email, first.password, first.totpSecret);
    expect(login.status).toBe(200);

    await expect(provisionAdmin(ctx(), { email, name: 'Root', role: 'company_super_admin' })).rejects.toThrow(
      /already exists/,
    );

    const rotated = await provisionAdmin(ctx(), { email, name: 'Root', role: 'company_super_admin', reset: true });
    expect(rotated.created).toBe(false);
    expect(rotated.password).not.toBe(first.password);
    expect((await h.adminLogin(email, first.password, first.totpSecret)).status).toBeGreaterThanOrEqual(400);
    expect((await h.adminLogin(email, rotated.password, rotated.totpSecret)).status).toBe(200);
  });

  it('provisions a merchant, product and staff that can sign in', async () => {
    const slug = `m-${suffix}`;
    const merchant = await provisionMerchant(ctx(), {
      slug,
      legalName: 'Pilot Merchant LLC',
      nameAr: 'تاجر تجريبي',
      nameEn: 'Pilot Merchant',
      branchCode: 'DAM-01',
      branchNameAr: 'دمشق',
      branchNameEn: 'Damascus',
      city: 'Damascus',
    });
    const again = await provisionMerchant(ctx(), {
      slug,
      legalName: 'Pilot Merchant LLC',
      nameAr: 'تاجر تجريبي',
      nameEn: 'Pilot Merchant',
      branchCode: 'DAM-01',
      branchNameAr: 'دمشق',
      branchNameEn: 'Damascus',
      city: 'Damascus',
    });
    expect(again).toEqual(merchant);

    await provisionProduct(ctx(), {
      merchantSlug: slug,
      nameAr: 'بطاقة',
      nameEn: 'Gift card',
      fixedAmountsMinor: ['5000000'],
      allowCustomAmount: true,
      minAmountMinor: 1_000_000n,
      maxAmountMinor: 100_000_000n,
      validityDays: 365,
    });

    const email = `cashier-${suffix}@merchant.example.org`;
    await expect(
      provisionMerchantStaff(ctx(), { merchantSlug: slug, email, name: 'C', role: 'merchant_cashier' }),
    ).rejects.toThrow(/branch-code/);
    const creds = await provisionMerchantStaff(ctx(), {
      merchantSlug: slug,
      email,
      name: 'Cashier',
      role: 'merchant_cashier',
      branchCode: 'DAM-01',
    });
    expect((await h.merchantLogin(email, creds.password, creds.totpSecret)).status).toBe(200);
  });

  it('provisions a partner with limits and a cashier that can sign in', async () => {
    const slug = `p-${suffix}`;
    const partner = await provisionPartner(ctx(), {
      slug,
      legalName: 'Pilot Exchange Co',
      nameAr: 'صرافة',
      nameEn: 'Pilot Exchange',
      dailyCashLimitMinor: 500_000_000n,
      totalCashLimitMinor: 5_000_000_000n,
      shopCode: 'SHOP-1',
      shopNameAr: 'فرع',
      shopNameEn: 'Branch',
      city: 'Damascus',
      address: 'Midan',
      openingHours: '09:00-20:00',
    });
    const email = `cashier-${suffix}@partner.example.org`;
    const creds = await provisionPartnerStaff(ctx(), {
      partnerSlug: slug,
      email,
      name: 'Cashier',
      role: 'partner_cashier',
      shopCode: 'SHOP-1',
    });
    expect((await h.partnerLogin(email, creds.password, creds.totpSecret)).status).toBe(200);
    await expect(
      provisionPartnerStaff(ctx(), { partnerSlug: slug, email, name: 'C', role: 'partner_cashier', shopCode: 'NOPE' }),
    ).rejects.toThrow(/Unknown shop/);
    expect(partner.shopId).toBeTruthy();
  });

  it('records an audit entry without secrets', async () => {
    const rows = await h.db.db.select().from(auditLogs).where(eq(auditLogs.actorId, 'provision-cli:vitest'));
    expect(rows.length).toBeGreaterThan(0);
    const blob = JSON.stringify(rows);
    expect(blob).not.toMatch(/password|totpSecret|otpauth/i);
  });
});
