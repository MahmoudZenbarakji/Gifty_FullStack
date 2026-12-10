import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs } from '@gifty/db';
import { startHarness, type Harness } from './harness';

describe.skipIf(!process.env.DATABASE_URL)('Admin staff onboarding', () => {
  let h: Harness;
  let ops: { token: string; userId: string };
  let auditor: { token: string; userId: string };

  beforeAll(async () => {
    h = await startHarness();
    ops = await h.adminToken('company_operations');
    auditor = await h.adminToken('company_auditor');
  });

  afterAll(async () => {
    await h?.stop();
  });

  it('creates merchant cashier with TOTP, logs in, disables, and resets credentials', async () => {
    const merchant = await h.createMerchant();
    const email = `cashier-${Date.now().toString(36)}@merchant.example.org`;

    const denied = await h.api('POST', `/admin/merchants/${merchant.merchantId}/staff`, {
      token: auditor.token,
      body: {
        email,
        displayName: 'Cashier',
        role: 'merchant_cashier',
        branchId: merchant.branchId,
      },
    });
    expect(denied.status).toBe(403);

    const created = await h.api('POST', `/admin/merchants/${merchant.merchantId}/staff`, {
      token: ops.token,
      body: {
        email,
        displayName: 'Cashier One',
        role: 'merchant_cashier',
        branchId: merchant.branchId,
        password: 'Merchant#Local9999',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.email).toBe(email);
    expect(created.body.totpEnabled).toBe(true);
    expect(created.body.password).toBe('Merchant#Local9999');
    expect(created.body.totpSecret).toMatch(/^[A-Z2-7]{32}$/);
    expect(created.body.otpauthUri).toContain(created.body.totpSecret);

    const login = await h.merchantLogin(email, created.body.password, created.body.totpSecret);
    expect(login.status).toBe(200);

    const detail = await h.api('GET', `/admin/merchants/${merchant.merchantId}`, { token: ops.token });
    expect(detail.status).toBe(200);
    expect(detail.body.staff.some((row: { email: string }) => row.email === email)).toBe(true);

    const disabled = await h.api('PATCH', `/admin/staff/${created.body.id}`, {
      token: ops.token,
      body: { status: 'suspended' },
    });
    expect(disabled.status).toBe(200);
    expect(disabled.body.status).toBe('suspended');
    expect((await h.merchantLogin(email, created.body.password, created.body.totpSecret)).status).toBeGreaterThanOrEqual(
      400,
    );

    const enabled = await h.api('PATCH', `/admin/staff/${created.body.id}`, {
      token: ops.token,
      body: { status: 'active' },
    });
    expect(enabled.status).toBe(200);

    const resetDenied = await h.api('POST', `/admin/staff/${created.body.id}/reset-credentials`, {
      token: ops.token,
      body: {},
    });
    expect(resetDenied.status).toBe(400);

    const reset = await h.api('POST', `/admin/staff/${created.body.id}/reset-credentials`, {
      token: ops.token,
      body: { confirm: true },
    });
    expect(reset.status).toBe(200);
    expect(reset.body.password).not.toBe(created.body.password);
    expect(reset.body.totpSecret).not.toBe(created.body.totpSecret);
    expect((await h.merchantLogin(email, created.body.password, created.body.totpSecret)).status).toBeGreaterThanOrEqual(
      400,
    );
    expect((await h.merchantLogin(email, reset.body.password, reset.body.totpSecret)).status).toBe(200);

    const audits = await h.db.db.select().from(auditLogs).where(eq(auditLogs.actorId, ops.userId));
    const actions = audits.map((row) => row.action);
    expect(actions).toContain('admin.staff.user_created');
    expect(actions).toContain('admin.staff.user_disabled');
    expect(actions).toContain('admin.staff.user_enabled');
    expect(actions).toContain('admin.staff.credentials_reset');
    const blob = JSON.stringify(audits.filter((row) => String(row.action).startsWith('admin.staff.')));
    expect(blob).not.toMatch(/Merchant#Local9999|totpSecret|otpauth:\/\//i);
  });

  it('creates a partner with commission_bps and a cashier that can sign in', async () => {
    const slug = `exch-${Date.now().toString(36)}`;
    const partner = await h.api('POST', '/admin/partners', {
      token: ops.token,
      body: {
        slug,
        legalName: 'Pilot Exchange LLC',
        displayNameAr: 'صرافة تجريبية',
        displayNameEn: 'Pilot Exchange',
        commissionBps: 175,
        dailyCashLimitMinor: '500000000',
        totalCashLimitMinor: '5000000000',
        shop: {
          code: 'MIDAN-1',
          nameAr: 'الميدان',
          nameEn: 'Midan',
          city: 'Damascus',
          address: 'Midan square',
          openingHours: '09:00-21:00',
        },
      },
    });
    expect(partner.status).toBe(201);
    expect(partner.body.commissionBps).toBe(175);
    expect(partner.body.shops).toHaveLength(1);
    expect(partner.body.staff).toEqual([]);

    const updated = await h.api('PATCH', `/admin/partners/${partner.body.id}`, {
      token: ops.token,
      body: { commissionBps: 200 },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.commissionBps).toBe(200);

    const email = `pcashier-${Date.now().toString(36)}@partner.example.org`;
    const staff = await h.api('POST', `/admin/partners/${partner.body.id}/staff`, {
      token: ops.token,
      body: {
        email,
        displayName: 'Partner Cashier',
        role: 'partner_cashier',
        shopId: partner.body.shops[0].id,
      },
    });
    expect(staff.status).toBe(201);
    expect(staff.body.password.length).toBeGreaterThanOrEqual(20);
    expect(staff.body.otpauthUri).toContain(staff.body.totpSecret);
    expect((await h.partnerLogin(email, staff.body.password, staff.body.totpSecret)).status).toBe(200);

    const listed = await h.api('GET', '/admin/partners', { token: ops.token });
    expect(listed.status).toBe(200);
    const row = listed.body.items.find((item: { slug: string }) => item.slug === slug);
    expect(row.commissionBps).toBe(200);
    expect(row.staffCount).toBe(1);

    const partnerAudits = await h.db.db.select().from(auditLogs).where(eq(auditLogs.targetId, partner.body.id));
    expect(partnerAudits.some((row) => row.action === 'admin.partners.partner_created')).toBe(true);
    expect(partnerAudits.some((row) => row.action === 'admin.partners.partner_updated')).toBe(true);
  });
});
