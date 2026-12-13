import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs, catalogCategories, giftCards, giftCardProducts, merchants, orders } from '@gifty/db';
import { checkLedgerInvariants } from '@gifty/db';
import { startHarness, type Harness } from './harness';

describe.skipIf(!process.env.DATABASE_URL)('Merchant product templates + exception issue', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness();
  });

  afterAll(async () => {
    await h?.stop();
  });

  it('lets merchant admin manage templates scoped to onboarding category and issue a logged exception card', async () => {
    const slug = `cafe-${Date.now().toString(36)}`;
    await h.db.db.insert(catalogCategories).values({
      slug,
      nameAr: 'مقاهي',
      nameEn: 'Cafes',
      sortOrder: 10,
    });

    const created = await h.createMerchant();
    await h.db.db.update(merchants).set({ category: slug }).where(eq(merchants.id, created.merchantId));

    const adminStaff = await h.createMerchantStaff({
      merchantId: created.merchantId,
      branchId: created.branchId,
      role: 'merchant_admin',
    });
    const adminLogin = await h.merchantLogin(adminStaff.email, adminStaff.password, adminStaff.totpSecret);
    expect(adminLogin.status).toBeLessThan(300);
    const adminToken = adminLogin.body.token as string;

    const cashierStaff = await h.createMerchantStaff({
      merchantId: created.merchantId,
      branchId: created.branchId,
      role: 'merchant_cashier',
    });
    const cashierLogin = await h.merchantLogin(cashierStaff.email, cashierStaff.password, cashierStaff.totpSecret);
    const cashierToken = cashierLogin.body.token as string;

    const denied = await h.api('POST', '/merchant/products', {
      token: cashierToken,
      body: {
        nameAr: 'ممنوع',
        nameEn: 'Denied',
        fixedAmountsMinor: ['1000000'],
        allowCustomAmount: false,
        minAmountMinor: '1000000',
        maxAmountMinor: '1000000',
        validityDays: 365,
      },
    });
    expect(denied.status).toBe(403);

    const listedBefore = await h.api('GET', '/merchant/products', { token: adminToken });
    expect(listedBefore.status).toBe(200);
    expect(listedBefore.body.category.slug).toBe(slug);
    expect(listedBefore.body.category.nameEn).toBe('Cafes');
    expect(listedBefore.body.items.length).toBeGreaterThanOrEqual(1);

    const createdProduct = await h.api('POST', '/merchant/products', {
      token: adminToken,
      body: {
        nameAr: 'بطاقة ضيافة',
        nameEn: 'Hospitality card',
        fixedAmountsMinor: ['2500000', '5000000'],
        allowCustomAmount: false,
        minAmountMinor: '2500000',
        maxAmountMinor: '5000000',
        validityDays: 180,
        status: 'active',
      },
    });
    expect(createdProduct.status).toBe(201);
    expect(createdProduct.body.nameEn).toBe('Hospitality card');
    expect(createdProduct.body.fixedAmountsMinor).toEqual(['2500000', '5000000']);
    expect(createdProduct.body.merchantId).toBe(created.merchantId);

    const updated = await h.api('PATCH', `/merchant/products/${createdProduct.body.id}`, {
      token: adminToken,
      body: { status: 'suspended' },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.status).toBe('suspended');

    const reactivated = await h.api('PATCH', `/merchant/products/${createdProduct.body.id}`, {
      token: adminToken,
      body: { status: 'active' },
    });
    expect(reactivated.status).toBe(200);

    const badAmount = await h.api('POST', '/merchant/cards/exception-issue', {
      token: adminToken,
      headers: { 'idempotency-key': `exc-bad-${Date.now()}` },
      body: {
        productId: createdProduct.body.id,
        amountMinor: '1110000',
        customerPhone: '+963955512345',
        reasonKind: 'compensation',
        reason: 'Wrong amount should be rejected by template rules',
      },
    });
    expect(badAmount.status).toBe(422);
    expect(badAmount.body.code).toBe('INVALID_AMOUNT');

    const cashierDenied = await h.api('POST', '/merchant/cards/exception-issue', {
      token: cashierToken,
      headers: { 'idempotency-key': `exc-cash-${Date.now()}` },
      body: {
        productId: createdProduct.body.id,
        amountMinor: '2500000',
        customerPhone: '+963955512346',
        reasonKind: 'in_store_gift',
        reason: 'Cashiers must not free-mint exception cards',
      },
    });
    expect(cashierDenied.status).toBe(403);

    const idemKey = `exc-ok-${Date.now()}`;
    const issued = await h.api('POST', '/merchant/cards/exception-issue', {
      token: adminToken,
      headers: { 'idempotency-key': idemKey },
      body: {
        productId: createdProduct.body.id,
        amountMinor: '2500000',
        customerPhone: '0955512347',
        customerDisplayName: 'Exception Guest',
        reasonKind: 'compensation',
        reason: 'Guest compensation after delayed order at the cafe',
      },
    });
    expect(issued.status).toBe(201);
    expect(issued.body.categorySlug).toBe(slug);
    expect(issued.body.amountMinor).toBe('2500000');
    expect(issued.body.code).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
    expect(issued.body.customerPhoneMasked).toContain('****');

    const replay = await h.api('POST', '/merchant/cards/exception-issue', {
      token: adminToken,
      headers: { 'idempotency-key': idemKey },
      body: {
        productId: createdProduct.body.id,
        amountMinor: '2500000',
        customerPhone: '0955512347',
        customerDisplayName: 'Exception Guest',
        reasonKind: 'compensation',
        reason: 'Guest compensation after delayed order at the cafe',
      },
    });
    expect(replay.status).toBe(201);
    expect(replay.body.cardId).toBe(issued.body.cardId);

    const [order] = await h.db.db.select().from(orders).where(eq(orders.id, issued.body.orderId)).limit(1);
    expect(order?.paymentMethod).toBe('merchant_exception');
    expect(order?.status).toBe('paid');

    const [card] = await h.db.db.select().from(giftCards).where(eq(giftCards.id, issued.body.cardId)).limit(1);
    expect(card?.balanceMinor).toBe(2_500_000n);
    expect(card?.merchantId).toBe(created.merchantId);

    const audits = await h.db.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.targetId, issued.body.cardId), eq(auditLogs.action, 'merchant.card.exception_issued')));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0]?.metadataJson ?? {})).toContain(slug);
    expect(JSON.stringify(audits[0]?.metadataJson ?? {})).toContain('compensation');
    expect(JSON.stringify(audits)).not.toContain(issued.body.code);

    const productAudits = await h.db.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.targetId, createdProduct.body.id));
    expect(productAudits.some((row) => row.action === 'merchant.product.created')).toBe(true);
    expect(productAudits.some((row) => row.action === 'merchant.product.updated')).toBe(true);

    const invariants = await checkLedgerInvariants(h.db.db);
    expect(invariants.ok).toBe(true);

    // Seed product from createMerchant stays; new template is listed.
    const listed = await h.api('GET', '/merchant/products', { token: adminToken });
    expect(listed.body.items.some((row: { id: string }) => row.id === createdProduct.body.id)).toBe(true);
    expect(listed.body.items.every((row: { merchantId: string }) => row.merchantId === created.merchantId)).toBe(true);

    // Foreign merchant product cannot be patched.
    const other = await h.createMerchant();
    const foreign = await h.api('PATCH', `/merchant/products/${(await h.db.db.select().from(giftCardProducts).where(eq(giftCardProducts.merchantId, other.merchantId)).limit(1))[0]!.id}`, {
      token: adminToken,
      body: { nameEn: 'Hijack' },
    });
    expect(foreign.status).toBe(404);
  });

  it('blocks exception issue when merchant has no onboarding category', async () => {
    const created = await h.createMerchant();
    await h.db.db.update(merchants).set({ category: null }).where(eq(merchants.id, created.merchantId));
    const staff = await h.createMerchantStaff({
      merchantId: created.merchantId,
      branchId: created.branchId,
      role: 'merchant_admin',
    });
    const login = await h.merchantLogin(staff.email, staff.password, staff.totpSecret);
    const token = login.body.token as string;

    const [product] = await h.db.db
      .select()
      .from(giftCardProducts)
      .where(eq(giftCardProducts.merchantId, created.merchantId))
      .limit(1);

    const response = await h.api('POST', '/merchant/cards/exception-issue', {
      token,
      headers: { 'idempotency-key': `exc-nocat-${Date.now()}` },
      body: {
        productId: product!.id,
        amountMinor: product!.minAmountMinor.toString(),
        customerPhone: '+963955599999',
        reasonKind: 'other',
        reason: 'Should fail because category is missing on merchant',
      },
    });
    expect(response.status).toBe(422);
    expect(response.body.code).toBe('CATEGORY_REQUIRED');
  });
});
