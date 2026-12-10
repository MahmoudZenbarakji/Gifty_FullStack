import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs, catalogCategories, giftCardProducts, merchants } from '@gifty/db';
import { startHarness, type Harness } from './harness';

describe.skipIf(!process.env.DATABASE_URL)('Admin catalog management', () => {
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

  it('lets operations create and update a category, merchant, and product with audit rows', async () => {
    const slug = `travel-${Date.now().toString(36)}`;
    const createdCategory = await h.api('POST', '/admin/categories', {
      token: ops.token,
      body: {
        slug,
        nameAr: 'سفر',
        nameEn: 'Travel',
        sortOrder: 90,
      },
    });
    expect(createdCategory.status).toBe(201);
    expect(createdCategory.body.slug).toBe(slug);
    expect(createdCategory.body.nameEn).toBe('Travel');

    const updatedCategory = await h.api('PATCH', `/admin/categories/${createdCategory.body.id}`, {
      token: ops.token,
      body: { nameEn: 'Travel & Hotels', sortOrder: 95 },
    });
    expect(updatedCategory.status).toBe(200);
    expect(updatedCategory.body.nameEn).toBe('Travel & Hotels');
    expect(updatedCategory.body.sortOrder).toBe(95);

    const publicCategories = await h.api('GET', '/catalog/categories');
    expect(publicCategories.status).toBe(200);
    expect(publicCategories.body.items.some((row: { slug: string }) => row.slug === slug)).toBe(true);

    const merchantSlug = `atlas-${Date.now().toString(36)}`;
    const createdMerchant = await h.api('POST', '/admin/merchants', {
      token: ops.token,
      body: {
        slug: merchantSlug,
        legalName: 'Atlas Travel LLC',
        displayNameAr: 'أطلس للسفر',
        displayNameEn: 'Atlas Travel',
        category: slug,
        brandColor: '#0B5F63',
        commissionBps: 750,
        branch: {
          code: 'DAM-01',
          nameAr: 'فرع دمشق',
          nameEn: 'Damascus Branch',
          city: 'Damascus',
        },
      },
    });
    expect(createdMerchant.status).toBe(201);
    expect(createdMerchant.body.slug).toBe(merchantSlug);
    expect(createdMerchant.body.category).toBe(slug);
    expect(createdMerchant.body.commissionBps).toBe(750);
    expect(createdMerchant.body.branches).toHaveLength(1);
    expect(createdMerchant.body.branchCount).toBe(1);
    expect(createdMerchant.body.productCount).toBe(0);

    const updatedMerchant = await h.api('PATCH', `/admin/merchants/${createdMerchant.body.id}`, {
      token: ops.token,
      body: { commissionBps: 800, status: 'active' },
    });
    expect(updatedMerchant.status).toBe(200);
    expect(updatedMerchant.body.commissionBps).toBe(800);

    const createdProduct = await h.api('POST', `/admin/merchants/${createdMerchant.body.id}/products`, {
      token: ops.token,
      body: {
        nameAr: 'بطاقة سفر أطلس',
        nameEn: 'Atlas travel card',
        descriptionAr: 'رحلات وفنادق',
        descriptionEn: 'Trips and hotels',
        fixedAmountsMinor: ['1000000', '2500000'],
        allowCustomAmount: true,
        minAmountMinor: '500000',
        maxAmountMinor: '5000000',
        validityDays: 180,
      },
    });
    expect(createdProduct.status).toBe(201);
    expect(createdProduct.body.fixedAmountsMinor).toEqual(['1000000', '2500000']);
    expect(createdProduct.body.status).toBe('active');

    const listed = await h.api('GET', '/admin/merchants', { token: ops.token });
    expect(listed.status).toBe(200);
    const listedMerchant = listed.body.items.find((row: { slug: string }) => row.slug === merchantSlug);
    expect(listedMerchant?.productCount).toBe(1);
    expect(listedMerchant?.branchCount).toBe(1);

    const disabled = await h.api('PATCH', `/admin/products/${createdProduct.body.id}`, {
      token: ops.token,
      body: { status: 'suspended' },
    });
    expect(disabled.status).toBe(200);
    expect(disabled.body.status).toBe('suspended');

    const catalog = await h.api('GET', '/catalog/merchants');
    expect(catalog.status).toBe(200);
    expect(catalog.body.items.some((row: { slug: string }) => row.slug === merchantSlug)).toBe(false);

    await h.api('PATCH', `/admin/products/${createdProduct.body.id}`, {
      token: ops.token,
      body: { status: 'active' },
    });
    const catalogActive = await h.api('GET', '/catalog/merchants');
    const catalogMerchant = catalogActive.body.items.find((row: { slug: string }) => row.slug === merchantSlug);
    expect(catalogMerchant).toBeTruthy();
    expect(catalogMerchant.products.some((product: { id: string }) => product.id === createdProduct.body.id)).toBe(true);

    const audits = await h.db.db
      .select({ action: auditLogs.action, targetId: auditLogs.targetId })
      .from(auditLogs)
      .where(eq(auditLogs.actorId, ops.userId));
    const actions = audits.map((row) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'admin.catalog.category_created',
        'admin.catalog.category_updated',
        'admin.catalog.merchant_created',
        'admin.catalog.merchant_updated',
        'admin.catalog.product_created',
        'admin.catalog.product_updated',
      ]),
    );

    const [categoryRow] = await h.db.db.select().from(catalogCategories).where(eq(catalogCategories.slug, slug));
    const [merchantRow] = await h.db.db.select().from(merchants).where(eq(merchants.slug, merchantSlug));
    const [productRow] = await h.db.db.select().from(giftCardProducts).where(eq(giftCardProducts.id, createdProduct.body.id));
    expect(categoryRow?.nameEn).toBe('Travel & Hotels');
    expect(merchantRow?.commissionBps).toBe(800);
    expect(productRow?.status).toBe('active');
  });

  it('rejects catalog mutations without tenants:manage and unknown category slugs', async () => {
    const denied = await h.api('POST', '/admin/categories', {
      token: auditor.token,
      body: { slug: 'denied-cat', nameAr: 'مرفوض', nameEn: 'Denied' },
    });
    expect(denied.status).toBe(403);

    const badMerchant = await h.api('POST', '/admin/merchants', {
      token: ops.token,
      body: {
        slug: `bad-${Date.now().toString(36)}`,
        legalName: 'Bad Merchant',
        displayNameAr: 'تاجر سيء',
        displayNameEn: 'Bad Merchant',
        category: 'does-not-exist',
      },
    });
    expect(badMerchant.status).toBe(400);
    expect(badMerchant.body.code).toBe('CATEGORY_NOT_FOUND');
  });
});
