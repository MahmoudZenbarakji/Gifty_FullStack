import { and, eq, sql } from 'drizzle-orm';
import {
  cardDeductions,
  catalogCategories,
  ensureLedgerAccount,
  giftCardProducts,
  giftCards,
  merchantBranches,
  merchants,
  orders,
  partnerPaymentCodes,
  partnerShops,
  partners,
  postLedgerTransaction,
  userRoles,
  users,
  type DbExecutor,
} from '@gifty/db';
import {
  cardCodeLastFour,
  encryptCardCode,
  encryptString,
  generatePaymentCode,
  hashCardCode,
  hashPassword,
  type CardCodeKeyring,
} from '@gifty/domain';
import { DEMO_CUSTOMERS } from './demo-credentials';
import { SEED_DEFAULTS } from './seed-defaults';

const DAY_MS = 86_400_000;
const SYP = 'SYP';

/** SYP whole units to minor units (1 SYP = 100 minor). */
const syp = (units: number): bigint => BigInt(units) * 100n;

interface DemoProduct {
  readonly nameAr: string;
  readonly nameEn: string;
  readonly descriptionAr: string;
  readonly descriptionEn: string;
  readonly fixedUnits: readonly number[];
  readonly minUnits: number;
  readonly maxUnits: number;
  readonly validityDays: number;
}

interface DemoBranch {
  readonly code: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly city: string;
}

interface DemoMerchant {
  readonly slug: string;
  readonly legalName: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly category: string;
  readonly brandColor: string;
  readonly commissionBps: number;
  readonly branches: readonly DemoBranch[];
  readonly products: readonly DemoProduct[];
}

/** Storefront category labels (admin-editable table). Seed keeps demos working without JSON edits. */
export const DEMO_CATEGORIES: readonly {
  readonly slug: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly sortOrder: number;
}[] = [
  { slug: 'cafe', nameAr: 'مقاهٍ', nameEn: 'Cafés', sortOrder: 10 },
  { slug: 'sweets', nameAr: 'حلويات', nameEn: 'Sweets', sortOrder: 20 },
  { slug: 'books', nameAr: 'كتب', nameEn: 'Books', sortOrder: 30 },
  { slug: 'fashion', nameAr: 'أزياء', nameEn: 'Fashion', sortOrder: 40 },
  { slug: 'electronics', nameAr: 'إلكترونيات', nameEn: 'Electronics', sortOrder: 50 },
  { slug: 'restaurants', nameAr: 'مطاعم', nameEn: 'Restaurants', sortOrder: 60 },
];

/** Merchants the customer catalog shows. `demo-cafe` already exists from the base seed; it only gains branding and extras. */
export const DEMO_MERCHANTS: readonly DemoMerchant[] = [
  {
    slug: SEED_DEFAULTS.merchantSlug,
    legalName: 'Demo Cafe LLC',
    nameAr: 'مقهى ديمو',
    nameEn: 'Demo Cafe',
    category: 'cafe',
    brandColor: '#0E7C86',
    commissionBps: SEED_DEFAULTS.merchantCommissionBps,
    branches: [],
    products: [
      {
        nameAr: 'باقة العائلة من مقهى ديمو',
        nameEn: 'Demo Cafe family pack',
        descriptionAr: 'قهوة وحلويات لأربعة أشخاص في أي فرع',
        descriptionEn: 'Coffee and dessert for four, at any branch',
        fixedUnits: [100_000, 200_000, 400_000],
        minUnits: 50_000,
        maxUnits: 1_000_000,
        validityDays: 180,
      },
    ],
  },
  {
    slug: SEED_DEFAULTS.yasminMerchantSlug,
    legalName: 'Yasmin Sweets Trading Co',
    nameAr: 'حلويات الياسمين',
    nameEn: 'Yasmin Sweets',
    category: 'sweets',
    brandColor: '#C2416B',
    commissionBps: 600,
    branches: [
      { code: 'DAMASCUS-01', nameAr: 'فرع باب توما', nameEn: 'Bab Touma Branch', city: 'Damascus' },
      { code: 'ALEPPO-01', nameAr: 'فرع العزيزية', nameEn: 'Aziziyeh Branch', city: 'Aleppo' },
    ],
    products: [
      {
        nameAr: 'علبة حلويات الياسمين',
        nameEn: 'Yasmin sweet box',
        descriptionAr: 'حلويات شامية طازجة يومياً، تُصرف في كل الفروع',
        descriptionEn: 'Fresh Levantine sweets made daily, redeemable at every branch',
        fixedUnits: [100_000, 250_000, 500_000],
        minUnits: 50_000,
        maxUnits: 1_500_000,
        validityDays: 365,
      },
      {
        nameAr: 'صندوق العيد الكبير',
        nameEn: 'Eid grand box',
        descriptionAr: 'هدية العيد المثالية لعائلة كاملة',
        descriptionEn: 'The perfect Eid gift for a whole family',
        fixedUnits: [750_000, 1_000_000],
        minUnits: 750_000,
        maxUnits: 1_000_000,
        validityDays: 120,
      },
    ],
  },
  {
    slug: 'cham-books',
    legalName: 'Cham Books & Stationery',
    nameAr: 'مكتبة الشام',
    nameEn: 'Cham Books',
    category: 'books',
    brandColor: '#2F5D8A',
    commissionBps: 700,
    branches: [
      { code: 'DAMASCUS-01', nameAr: 'فرع الصالحية', nameEn: 'Salhiyeh Branch', city: 'Damascus' },
      { code: 'HOMS-01', nameAr: 'فرع الحمراء', nameEn: 'Hamra Branch', city: 'Homs' },
    ],
    products: [
      {
        nameAr: 'بطاقة محبي الكتب',
        nameEn: 'Book lover card',
        descriptionAr: 'روايات ودواوين وقرطاسية بين يديك',
        descriptionEn: 'Novels, poetry and stationery of your choice',
        fixedUnits: [75_000, 150_000, 300_000],
        minUnits: 25_000,
        maxUnits: 1_000_000,
        validityDays: 365,
      },
    ],
  },
  {
    slug: 'aleppo-atelier',
    legalName: 'Aleppo Atelier Fashion LLC',
    nameAr: 'أتيليه حلب',
    nameEn: 'Aleppo Atelier',
    category: 'fashion',
    brandColor: '#A3711F',
    commissionBps: 800,
    branches: [
      { code: 'ALEPPO-01', nameAr: 'فرع الجميلية', nameEn: 'Jamiliyeh Branch', city: 'Aleppo' },
      { code: 'DAMASCUS-01', nameAr: 'فرع أبو رمانة', nameEn: 'Abu Rummaneh Branch', city: 'Damascus' },
    ],
    products: [
      {
        nameAr: 'بطاقة الأتيليه',
        nameEn: 'Atelier style card',
        descriptionAr: 'أزياء وأقمشة وخياطة حسب الطلب',
        descriptionEn: 'Ready-to-wear, fabrics and made-to-measure tailoring',
        fixedUnits: [250_000, 500_000, 1_000_000],
        minUnits: 100_000,
        maxUnits: 3_000_000,
        validityDays: 365,
      },
    ],
  },
  {
    slug: 'souq-tech',
    legalName: 'Souq Tech Electronics',
    nameAr: 'سوق التقنية',
    nameEn: 'Souq Tech',
    category: 'electronics',
    brandColor: '#1D6FD8',
    commissionBps: 400,
    branches: [{ code: 'DAMASCUS-01', nameAr: 'فرع المزة', nameEn: 'Mezzeh Branch', city: 'Damascus' }],
    products: [
      {
        nameAr: 'بطاقة التقنية',
        nameEn: 'Tech gift card',
        descriptionAr: 'هواتف وإكسسوارات وأجهزة منزلية ذكية',
        descriptionEn: 'Phones, accessories and smart home gear',
        fixedUnits: [500_000, 1_000_000, 2_000_000],
        minUnits: 200_000,
        maxUnits: 5_000_000,
        validityDays: 365,
      },
    ],
  },
  {
    slug: 'bab-sharqi-grill',
    legalName: 'Bab Sharqi Grill House',
    nameAr: 'مشويات باب شرقي',
    nameEn: 'Bab Sharqi Grill',
    category: 'restaurants',
    brandColor: '#B83A2E',
    commissionBps: 500,
    branches: [{ code: 'DAMASCUS-01', nameAr: 'فرع باب شرقي', nameEn: 'Bab Sharqi Branch', city: 'Damascus' }],
    products: [
      {
        nameAr: 'وليمة باب شرقي',
        nameEn: 'Bab Sharqi feast',
        descriptionAr: 'مشاوي ومقبلات على نار الفحم لعائلتك وأصدقائك',
        descriptionEn: 'Charcoal grills and mezze for family and friends',
        fixedUnits: [150_000, 300_000, 600_000],
        minUnits: 75_000,
        maxUnits: 2_000_000,
        validityDays: 240,
      },
    ],
  },
];

interface PartnerSpec {
  readonly slug: string;
  readonly legalName: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly commissionBps: number;
  readonly shops: readonly {
    readonly code: string;
    readonly nameAr: string;
    readonly nameEn: string;
    readonly city: string;
    readonly address: string;
  }[];
}

const DEMO_PARTNERS: readonly PartnerSpec[] = [
  {
    slug: SEED_DEFAULTS.partnerSlug,
    legalName: 'Demo Exchange Co',
    nameAr: 'ديمو للصرافة',
    nameEn: 'Demo Exchange',
    commissionBps: SEED_DEFAULTS.partnerCommissionBps,
    shops: [
      { code: 'DAMASCUS-02', nameAr: 'فرع دمشق - المزة', nameEn: 'Damascus - Mezzeh Branch', city: 'Damascus', address: 'Mezzeh Autostrad, Damascus' },
    ],
  },
  {
    slug: SEED_DEFAULTS.chamPartnerSlug,
    legalName: 'Cham Exchange & Transfers',
    nameAr: 'الشام للصرافة',
    nameEn: 'Cham Exchange',
    commissionBps: SEED_DEFAULTS.chamPartnerCommissionBps,
    shops: [
      { code: 'ALEPPO-01', nameAr: 'فرع حلب - العزيزية', nameEn: 'Aleppo - Aziziyeh Shop', city: 'Aleppo', address: 'Aziziyeh, Aleppo' },
      { code: 'HOMS-01', nameAr: 'فرع حمص - الحمراء', nameEn: 'Homs - Hamra Shop', city: 'Homs', address: 'Hamra Street, Homs' },
    ],
  },
];

type OnlineRail = 'bank_card' | 'syriatel_cash' | 'mtn_cash' | 'shamcash';

interface DemoDeduction {
  readonly units: number;
  readonly branchCode: string;
  readonly daysAgo: number;
  readonly reference?: string;
}

interface DemoCard {
  readonly orderNumber: string;
  readonly code: string;
  readonly merchantSlug: string;
  readonly productNameEn: string;
  readonly customerPhone: string;
  readonly faceUnits: number;
  readonly paidDaysAgo: number;
  readonly via: { readonly kind: 'online'; readonly rail: OnlineRail } | { readonly kind: 'partner_cash'; readonly partnerSlug: string; readonly shopCode: string };
  readonly deductions?: readonly DemoDeduction[];
  readonly expired?: boolean;
}

const P = SEED_DEFAULTS.customerPhone;
const LAYLA = '+963922222222';
const NOUR = '+963944444444';

/** Issued cards beyond the base seed's DEMK-2222-3333-4444. Codes only use the card alphabet (no 0, 1, I, L, O). */
export const DEMO_CARDS: readonly DemoCard[] = [
  {
    orderNumber: 'GFT-DEMO0001', code: 'DEMK-7777-8888-9999', merchantSlug: SEED_DEFAULTS.merchantSlug,
    productNameEn: 'Demo Cafe family pack', customerPhone: P, faceUnits: 200_000, paidDaysAgo: 12,
    via: { kind: 'online', rail: 'syriatel_cash' },
    deductions: [
      { units: 45_000, branchCode: SEED_DEFAULTS.merchantBranchCode, daysAgo: 8, reference: 'Table 4' },
      { units: 30_000, branchCode: SEED_DEFAULTS.merchantBranchCode, daysAgo: 2, reference: 'Takeaway' },
    ],
  },
  {
    orderNumber: 'GFT-DEMO0002', code: 'YASM-3333-4444-5555', merchantSlug: SEED_DEFAULTS.yasminMerchantSlug,
    productNameEn: 'Yasmin sweet box', customerPhone: LAYLA, faceUnits: 250_000, paidDaysAgo: 5,
    via: { kind: 'partner_cash', partnerSlug: SEED_DEFAULTS.partnerSlug, shopCode: SEED_DEFAULTS.shopCode },
  },
  {
    orderNumber: 'GFT-DEMO0003', code: 'YASM-6666-7777-8888', merchantSlug: SEED_DEFAULTS.yasminMerchantSlug,
    productNameEn: 'Yasmin sweet box', customerPhone: LAYLA, faceUnits: 500_000, paidDaysAgo: 18,
    via: { kind: 'online', rail: 'bank_card' },
    deductions: [
      { units: 120_000, branchCode: 'DAMASCUS-01', daysAgo: 14, reference: 'Order 1042' },
      { units: 85_000, branchCode: 'DAMASCUS-01', daysAgo: 6, reference: 'Order 1131' },
    ],
  },
  {
    orderNumber: 'GFT-DEMO0009', code: 'YASM-8888-2222-9999', merchantSlug: SEED_DEFAULTS.yasminMerchantSlug,
    productNameEn: 'Yasmin sweet box', customerPhone: LAYLA, faceUnits: 100_000, paidDaysAgo: 30,
    via: { kind: 'online', rail: 'syriatel_cash' },
    deductions: [{ units: 100_000, branchCode: 'ALEPPO-01', daysAgo: 21, reference: 'Order 0877' }],
  },
  {
    orderNumber: 'GFT-DEMO0004', code: 'BOOK-2222-5555-7777', merchantSlug: 'cham-books',
    productNameEn: 'Book lover card', customerPhone: LAYLA, faceUnits: 75_000, paidDaysAgo: 25,
    via: { kind: 'partner_cash', partnerSlug: SEED_DEFAULTS.chamPartnerSlug, shopCode: 'ALEPPO-01' },
  },
  {
    orderNumber: 'GFT-DEMO0005', code: 'BOOK-3333-6666-8888', merchantSlug: 'cham-books',
    productNameEn: 'Book lover card', customerPhone: NOUR, faceUnits: 150_000, paidDaysAgo: 3,
    via: { kind: 'partner_cash', partnerSlug: SEED_DEFAULTS.chamPartnerSlug, shopCode: 'HOMS-01' },
  },
  {
    orderNumber: 'GFT-DEMO0006', code: 'GRIL-4444-5555-6666', merchantSlug: 'bab-sharqi-grill',
    productNameEn: 'Bab Sharqi feast', customerPhone: NOUR, faceUnits: 300_000, paidDaysAgo: 1,
    via: { kind: 'online', rail: 'shamcash' },
  },
  {
    orderNumber: 'GFT-DEMO0007', code: 'ATLR-2222-3333-4444', merchantSlug: 'aleppo-atelier',
    productNameEn: 'Atelier style card', customerPhone: NOUR, faceUnits: 500_000, paidDaysAgo: 9,
    via: { kind: 'online', rail: 'mtn_cash' },
  },
  {
    orderNumber: 'GFT-DEMO0008', code: 'DEMK-9999-2222-3333', merchantSlug: SEED_DEFAULTS.merchantSlug,
    productNameEn: 'Demo Cafe family pack', customerPhone: NOUR, faceUnits: 100_000, paidDaysAgo: 220,
    via: { kind: 'online', rail: 'bank_card' }, expired: true,
  },
];

export interface DemoSeedContext {
  readonly tx: DbExecutor;
  readonly keyBytes: Buffer;
  readonly fixedTotpSecret: string | undefined;
  readonly cardSecrets: { readonly pepper: string; readonly keyring: CardCodeKeyring } | undefined;
  /** user ids of merchant staff that perform demo deductions, by merchant slug */
  readonly cashierByMerchant: Map<string, string>;
}

export interface DemoSeedSummary {
  readonly merchants: number;
  readonly customers: number;
  readonly cardsIssued: number;
  readonly ordersCreated: number;
  readonly deductions: number;
}

export async function seedDemoData(ctx: DemoSeedContext): Promise<DemoSeedSummary> {
  const { tx, keyBytes } = ctx;
  const merchantIds = new Map<string, string>();
  const branchIds = new Map<string, string>();
  const productIds = new Map<string, string>();
  const productValidity = new Map<string, number>();

  for (const category of DEMO_CATEGORIES) {
    await tx
      .insert(catalogCategories)
      .values({
        slug: category.slug,
        nameAr: category.nameAr,
        nameEn: category.nameEn,
        sortOrder: category.sortOrder,
        status: 'active',
      })
      .onConflictDoUpdate({
        target: catalogCategories.slug,
        set: {
          nameAr: category.nameAr,
          nameEn: category.nameEn,
          sortOrder: category.sortOrder,
          status: 'active',
          updatedAt: sql`now()`,
        },
      });
  }

  for (const spec of DEMO_MERCHANTS) {
    await tx
      .insert(merchants)
      .values({
        slug: spec.slug,
        legalName: spec.legalName,
        displayNameAr: spec.nameAr,
        displayNameEn: spec.nameEn,
        commissionBps: spec.commissionBps,
        category: spec.category,
        brandColor: spec.brandColor,
      })
      .onConflictDoUpdate({
        target: merchants.slug,
        set: { category: spec.category, brandColor: spec.brandColor, updatedAt: sql`now()` },
      });
    const [merchant] = await tx.select().from(merchants).where(eq(merchants.slug, spec.slug));
    if (!merchant) throw new Error(`seed: merchant ${spec.slug} missing`);
    merchantIds.set(spec.slug, merchant.id);

    for (const branch of spec.branches) {
      const [existing] = await tx
        .select({ id: merchantBranches.id })
        .from(merchantBranches)
        .where(and(eq(merchantBranches.merchantId, merchant.id), eq(merchantBranches.code, branch.code)))
        .limit(1);
      const id =
        existing?.id ??
        (
          await tx
            .insert(merchantBranches)
            .values({ merchantId: merchant.id, ...branch })
            .returning({ id: merchantBranches.id })
        )[0]?.id;
      if (!id) throw new Error('seed: branch missing');
      branchIds.set(`${spec.slug}:${branch.code}`, id);
    }

    for (const product of spec.products) {
      const [existing] = await tx
        .select()
        .from(giftCardProducts)
        .where(and(eq(giftCardProducts.merchantId, merchant.id), eq(giftCardProducts.nameEn, product.nameEn)))
        .limit(1);
      const row =
        existing ??
        (
          await tx
            .insert(giftCardProducts)
            .values({
              merchantId: merchant.id,
              nameAr: product.nameAr,
              nameEn: product.nameEn,
              descriptionAr: product.descriptionAr,
              descriptionEn: product.descriptionEn,
              currencyCode: SYP,
              fixedAmountsJson: product.fixedUnits.map((u) => syp(u).toString()),
              allowCustomAmount: product.fixedUnits.length > 0 && product.minUnits < product.maxUnits,
              minAmountMinor: syp(product.minUnits),
              maxAmountMinor: syp(product.maxUnits),
              validityDays: product.validityDays,
            })
            .returning()
        )[0];
      if (!row) throw new Error('seed: product missing');
      productIds.set(`${spec.slug}:${product.nameEn}`, row.id);
      productValidity.set(row.id, row.validityDays);
    }
  }

  // The base seed's own Demo Cafe branches and product are needed by the sample data below.
  const demoCafeId = merchantIds.get(SEED_DEFAULTS.merchantSlug) as string;
  const baseBranches = await tx.select().from(merchantBranches).where(eq(merchantBranches.merchantId, demoCafeId));
  for (const branch of baseBranches) branchIds.set(`${SEED_DEFAULTS.merchantSlug}:${branch.code}`, branch.id);

  const passwordMerchant = await hashPassword(SEED_DEFAULTS.merchantPassword);
  const passwordPartner = await hashPassword(SEED_DEFAULTS.cashierPassword);
  const merchantTotp = encryptString(keyBytes, 1, ctx.fixedTotpSecret ?? SEED_DEFAULTS.merchantTotpSecret);
  const partnerTotp = encryptString(keyBytes, 1, ctx.fixedTotpSecret ?? SEED_DEFAULTS.cashierTotpSecret);

  async function upsertStaff(input: {
    realm: 'merchant_staff' | 'partner_staff';
    email: string;
    displayName: string;
    passwordHash: string;
    totpSecretEncrypted: string;
    role: 'merchant_admin' | 'merchant_cashier' | 'partner_admin' | 'partner_cashier';
    merchantId?: string;
    branchId?: string | null;
    partnerId?: string;
    shopId?: string | null;
  }): Promise<string> {
    await tx
      .insert(users)
      .values({
        realm: input.realm,
        email: input.email,
        displayName: input.displayName,
        passwordHash: input.passwordHash,
        totpEnabled: true,
        totpSecretEncrypted: input.totpSecretEncrypted,
        preferredLocale: 'ar',
      })
      .onConflictDoUpdate({
        target: [users.realm, users.email],
        set: {
          passwordHash: input.passwordHash,
          totpEnabled: true,
          totpSecretEncrypted: input.totpSecretEncrypted,
          updatedAt: sql`now()`,
        },
      });
    const [user] = await tx
      .select()
      .from(users)
      .where(sql`${users.realm} = ${input.realm} AND ${users.email} = ${input.email}`);
    if (!user) throw new Error('seed: staff user missing');
    await tx.delete(userRoles).where(eq(userRoles.userId, user.id));
    await tx.insert(userRoles).values({
      userId: user.id,
      realm: input.realm,
      role: input.role,
      merchantId: input.merchantId,
      branchId: input.branchId ?? null,
      partnerId: input.partnerId,
      shopId: input.shopId ?? null,
    });
    return user.id;
  }

  const yasminId = merchantIds.get(SEED_DEFAULTS.yasminMerchantSlug) as string;
  await upsertStaff({
    realm: 'merchant_staff', email: SEED_DEFAULTS.yasminAdminEmail, displayName: 'Yasmin Admin',
    passwordHash: passwordMerchant, totpSecretEncrypted: merchantTotp, role: 'merchant_admin', merchantId: yasminId,
  });
  const yasminCashierId = await upsertStaff({
    realm: 'merchant_staff', email: SEED_DEFAULTS.yasminCashierEmail, displayName: 'Yasmin Cashier',
    passwordHash: passwordMerchant, totpSecretEncrypted: merchantTotp, role: 'merchant_cashier', merchantId: yasminId,
    branchId: branchIds.get(`${SEED_DEFAULTS.yasminMerchantSlug}:DAMASCUS-01`) ?? null,
  });
  ctx.cashierByMerchant.set(SEED_DEFAULTS.yasminMerchantSlug, yasminCashierId);

  const partnerIds = new Map<string, string>();
  const shopIds = new Map<string, string>();
  const partnerCashiers = new Map<string, string>();
  for (const spec of DEMO_PARTNERS) {
    await tx
      .insert(partners)
      .values({
        slug: spec.slug,
        legalName: spec.legalName,
        displayNameAr: spec.nameAr,
        displayNameEn: spec.nameEn,
        dailyCashLimitMinor: SEED_DEFAULTS.dailyCashLimitMinor,
        totalCashLimitMinor: SEED_DEFAULTS.totalCashLimitMinor,
        commissionBps: spec.commissionBps,
      })
      .onConflictDoNothing();
    const [partner] = await tx.select().from(partners).where(eq(partners.slug, spec.slug));
    if (!partner) throw new Error(`seed: partner ${spec.slug} missing`);
    partnerIds.set(spec.slug, partner.id);

    for (const shop of spec.shops) {
      const [existing] = await tx
        .select({ id: partnerShops.id })
        .from(partnerShops)
        .where(and(eq(partnerShops.partnerId, partner.id), eq(partnerShops.code, shop.code)))
        .limit(1);
      const id =
        existing?.id ??
        (
          await tx
            .insert(partnerShops)
            .values({ partnerId: partner.id, ...shop, openingHours: '09:00-20:00' })
            .returning({ id: partnerShops.id })
        )[0]?.id;
      if (!id) throw new Error('seed: shop missing');
      shopIds.set(`${spec.slug}:${shop.code}`, id);
    }
  }
  const [baseShop] = await tx
    .select({ id: partnerShops.id })
    .from(partnerShops)
    .where(and(eq(partnerShops.partnerId, partnerIds.get(SEED_DEFAULTS.partnerSlug) as string), eq(partnerShops.code, SEED_DEFAULTS.shopCode)))
    .limit(1);
  if (baseShop) shopIds.set(`${SEED_DEFAULTS.partnerSlug}:${SEED_DEFAULTS.shopCode}`, baseShop.id);

  const chamId = partnerIds.get(SEED_DEFAULTS.chamPartnerSlug) as string;
  await upsertStaff({
    realm: 'partner_staff', email: SEED_DEFAULTS.chamAdminEmail, displayName: 'Cham Partner Admin',
    passwordHash: passwordPartner, totpSecretEncrypted: partnerTotp, role: 'partner_admin', partnerId: chamId,
    shopId: shopIds.get(`${SEED_DEFAULTS.chamPartnerSlug}:ALEPPO-01`) ?? null,
  });
  const chamCashierId = await upsertStaff({
    realm: 'partner_staff', email: SEED_DEFAULTS.chamCashierEmail, displayName: 'Cham Cashier',
    passwordHash: passwordPartner, totpSecretEncrypted: partnerTotp, role: 'partner_cashier', partnerId: chamId,
    shopId: shopIds.get(`${SEED_DEFAULTS.chamPartnerSlug}:ALEPPO-01`) ?? null,
  });
  partnerCashiers.set(SEED_DEFAULTS.chamPartnerSlug, chamCashierId);
  const [demoCashier] = await tx
    .select({ id: users.id })
    .from(users)
    .where(sql`${users.realm} = 'partner_staff' AND ${users.email} = ${SEED_DEFAULTS.cashierEmail}`);
  if (demoCashier) partnerCashiers.set(SEED_DEFAULTS.partnerSlug, demoCashier.id);
  // Homs shop cashier: the Cham cashier is pinned to Aleppo, so Homs Redeems are recorded under the partner admin.
  const [chamAdmin] = await tx
    .select({ id: users.id })
    .from(users)
    .where(sql`${users.realm} = 'partner_staff' AND ${users.email} = ${SEED_DEFAULTS.chamAdminEmail}`);

  const customerIds = new Map<string, string>();
  for (const customer of DEMO_CUSTOMERS) {
    await tx
      .insert(users)
      .values({
        realm: 'customer',
        phone: customer.phone,
        displayName: customer.locale === 'ar' ? customer.nameAr : customer.nameEn,
        preferredLocale: customer.locale,
      })
      .onConflictDoNothing();
    const [row] = await tx
      .select({ id: users.id })
      .from(users)
      .where(sql`${users.realm} = 'customer' AND ${users.phone} = ${customer.phone}`);
    if (!row) throw new Error('seed: customer missing');
    customerIds.set(customer.phone, row.id);
  }

  let cardsIssued = 0;
  let deductionCount = 0;
  let ordersCreated = 0;

  const secrets = ctx.cardSecrets;
  if (secrets) {
    for (const card of DEMO_CARDS) {
      const codeHash = hashCardCode(secrets.pepper, card.code);
      const [existing] = await tx.select({ id: giftCards.id }).from(giftCards).where(eq(giftCards.codeHash, codeHash)).limit(1);
      if (existing) continue;

      const merchantId = merchantIds.get(card.merchantSlug) as string;
      const productId = productIds.get(`${card.merchantSlug}:${card.productNameEn}`);
      const customerId = customerIds.get(card.customerPhone);
      if (!productId || !customerId) throw new Error(`seed: card ${card.code} references unknown product or customer`);
      const face = syp(card.faceUnits);
      const paidAt = new Date(Date.now() - card.paidDaysAgo * DAY_MS);
      const validity = productValidity.get(productId) ?? 365;
      const expiresAt = card.expired
        ? new Date(Date.now() - 30 * DAY_MS)
        : new Date(paidAt.getTime() + validity * DAY_MS);
      const issuedAt = card.expired ? new Date(expiresAt.getTime() - validity * DAY_MS) : paidAt;

      const totalDeducted = (card.deductions ?? []).reduce((sum, d) => sum + syp(d.units), 0n);
      const balance = face - totalDeducted;
      const status = card.expired ? 'expired' : balance === 0n ? 'fully_used' : totalDeducted > 0n ? 'partially_used' : 'active';

      const paymentMethod = card.via.kind === 'online' ? card.via.rail : 'partner_cash';
      const [order] = await tx
        .insert(orders)
        .values({
          orderNumber: card.orderNumber,
          customerId,
          productId,
          merchantId,
          amountMinor: face,
          currencyCode: SYP,
          status: 'paid',
          paymentMethod,
          paidAt: issuedAt,
          createdAt: new Date(issuedAt.getTime() - 5 * 60_000),
          updatedAt: issuedAt,
        })
        .onConflictDoNothing({ target: orders.orderNumber })
        .returning();
      if (!order) continue;
      ordersCreated += 1;

      let receivableAccount: string;
      if (card.via.kind === 'partner_cash') {
        const partnerId = partnerIds.get(card.via.partnerSlug) as string;
        const shopId = shopIds.get(`${card.via.partnerSlug}:${card.via.shopCode}`) as string;
        const cashierId =
          card.via.shopCode === 'HOMS-01' && chamAdmin ? chamAdmin.id : (partnerCashiers.get(card.via.partnerSlug) as string);
        await tx.insert(partnerPaymentCodes).values({
          orderId: order.id,
          code: generatePaymentCode(),
          status: 'paid',
          amountMinor: face,
          currencyCode: SYP,
          expiresAt: new Date(issuedAt.getTime() + 2 * DAY_MS),
          redeemedAt: issuedAt,
          redeemedByUserId: cashierId,
          redeemedShopId: shopId,
          redeemedPartnerId: partnerId,
          createdAt: new Date(issuedAt.getTime() - 5 * 60_000),
        });
        receivableAccount = await ensureLedgerAccount(tx, {
          code: `PARTNER_CASH_HELD:${partnerId}:${SYP}`,
          name: 'Cash collected by partner, owed to the company',
          accountType: 'asset',
          currencyCode: SYP,
          partnerId,
        });
      } else {
        receivableAccount = await ensureLedgerAccount(tx, {
          code: `PSP_CLEARING:${SYP}`,
          name: 'Online payment clearing (stub PSP)',
          accountType: 'asset',
          currencyCode: SYP,
        });
      }

      const { encrypted, keyVersion } = encryptCardCode(secrets.keyring, card.code);
      const [created] = await tx
        .insert(giftCards)
        .values({
          orderId: order.id,
          ownerCustomerId: customerId,
          merchantId,
          productId,
          codeHash,
          codeEncrypted: encrypted,
          codeKeyVersion: keyVersion,
          codeLast4: cardCodeLastFour(card.code),
          status,
          faceValueMinor: face,
          balanceMinor: balance,
          currencyCode: SYP,
          issuedAt,
          expiresAt,
        })
        .returning({ id: giftCards.id });
      if (!created) throw new Error('seed: card missing');
      cardsIssued += 1;

      const liability = await ensureLedgerAccount(tx, {
        code: `GIFT_CARD_LIABILITY:${merchantId}:${SYP}`,
        name: 'Outstanding gift-card balances',
        accountType: 'liability',
        currencyCode: SYP,
        merchantId,
      });
      await postLedgerTransaction(tx, {
        txType: 'card_issue',
        referenceType: 'gift_card',
        referenceId: created.id,
        currencyCode: SYP,
        description: `Demo card ${card.code} issued by the local seed (order ${card.orderNumber})`,
        createdByActorId: 'seed',
        createdByRealm: 'company_admin',
        lines: [
          { accountId: receivableAccount, direction: 'debit', amountMinor: face, currencyCode: SYP },
          { accountId: liability, direction: 'credit', amountMinor: face, currencyCode: SYP },
        ],
      });

      let running = face;
      let step = 0;
      for (const deduction of card.deductions ?? []) {
        const cashierId = ctx.cashierByMerchant.get(card.merchantSlug);
        const branchId = branchIds.get(`${card.merchantSlug}:${deduction.branchCode}`);
        if (!cashierId || !branchId) throw new Error(`seed: deduction for ${card.code} has no cashier or branch`);
        const amount = syp(deduction.units);
        const payable = await ensureLedgerAccount(tx, {
          code: `MERCHANT_SETTLEMENT_PAYABLE:${merchantId}:${SYP}`,
          name: 'Owed to the merchant for card redemptions',
          accountType: 'liability',
          currencyCode: SYP,
          merchantId,
        });
        const { transactionId } = await postLedgerTransaction(tx, {
          txType: 'card_deduct',
          referenceType: 'gift_card',
          referenceId: created.id,
          currencyCode: SYP,
          description: `Demo deduction at branch ${deduction.branchCode}`,
          createdByActorId: cashierId,
          createdByRealm: 'merchant_staff',
          lines: [
            { accountId: liability, direction: 'debit', amountMinor: amount, currencyCode: SYP },
            { accountId: payable, direction: 'credit', amountMinor: amount, currencyCode: SYP },
          ],
        });
        step += 1;
        await tx.insert(cardDeductions).values({
          giftCardId: created.id,
          merchantId,
          branchId,
          deductedByUserId: cashierId,
          amountMinor: amount,
          balanceBeforeMinor: running,
          balanceAfterMinor: running - amount,
          currencyCode: SYP,
          spentAt: new Date(Date.now() - deduction.daysAgo * DAY_MS),
          reference: deduction.reference ?? null,
          ledgerTransactionId: transactionId,
          idempotencyKey: `seed-${card.orderNumber}-${step}`,
        });
        running -= amount;
        deductionCount += 1;
      }
    }

    ordersCreated += await seedPendingOrders(ctx, { merchantIds, productIds, customerIds, partnerIds, shopIds });
  }

  return {
    merchants: DEMO_MERCHANTS.length,
    customers: DEMO_CUSTOMERS.length,
    cardsIssued,
    ordersCreated,
    deductions: deductionCount,
  };
}

/**
 * Orders in the states a customer can act on: a cash payment code waiting for a cashier, an order with no
 * payment chosen yet (try the stub online rails), and an expired one. Pending codes are re-armed on every seed run.
 */
async function seedPendingOrders(
  ctx: DemoSeedContext,
  refs: {
    merchantIds: Map<string, string>;
    productIds: Map<string, string>;
    customerIds: Map<string, string>;
    partnerIds: Map<string, string>;
    shopIds: Map<string, string>;
  },
): Promise<number> {
  const { tx } = ctx;
  const omar = refs.customerIds.get('+963933333333') as string;
  const demo = refs.customerIds.get(SEED_DEFAULTS.customerPhone) as string;
  let created = 0;

  const ensureOrder = async (input: {
    orderNumber: string;
    customerId: string;
    merchantSlug: string;
    productNameEn: string;
    units: number;
    status: 'pending_payment' | 'expired';
    code?: { value: string; status: 'pending' | 'expired'; ttlMs: number };
  }): Promise<void> => {
    const now = Date.now();
    const [existing] = await tx.select({ id: orders.id }).from(orders).where(eq(orders.orderNumber, input.orderNumber)).limit(1);
    let orderId = existing?.id;
    if (!orderId) {
      const [order] = await tx
        .insert(orders)
        .values({
          orderNumber: input.orderNumber,
          customerId: input.customerId,
          productId: refs.productIds.get(`${input.merchantSlug}:${input.productNameEn}`) as string,
          merchantId: refs.merchantIds.get(input.merchantSlug) as string,
          amountMinor: syp(input.units),
          currencyCode: SYP,
          status: input.status,
          createdAt: new Date(now - (input.status === 'expired' ? 3 * DAY_MS : 10 * 60_000)),
        })
        .returning({ id: orders.id });
      if (!order) throw new Error('seed: pending order missing');
      orderId = order.id;
      created += 1;
    }
    if (!input.code) return;
    const [code] = await tx.select({ id: partnerPaymentCodes.id }).from(partnerPaymentCodes).where(eq(partnerPaymentCodes.orderId, orderId)).limit(1);
    if (!code) {
      await tx.insert(partnerPaymentCodes).values({
        orderId,
        code: input.code.value,
        status: input.code.status,
        amountMinor: syp(input.units),
        currencyCode: SYP,
        expiresAt: new Date(now + input.code.ttlMs),
      });
    } else if (input.code.status === 'pending') {
      await tx
        .update(partnerPaymentCodes)
        .set({ expiresAt: new Date(now + input.code.ttlMs), updatedAt: sql`now()` })
        .where(and(eq(partnerPaymentCodes.id, code.id), eq(partnerPaymentCodes.status, 'pending')));
    }
  };

  await ensureOrder({
    orderNumber: 'GFT-DEMO0011', customerId: omar, merchantSlug: 'cham-books', productNameEn: 'Book lover card', units: 75_000,
    status: 'pending_payment', code: { value: SEED_DEFAULTS.pendingCashCodeOmar, status: 'pending', ttlMs: 30 * DAY_MS },
  });
  await ensureOrder({
    orderNumber: 'GFT-DEMO0012', customerId: demo, merchantSlug: SEED_DEFAULTS.yasminMerchantSlug, productNameEn: 'Yasmin sweet box', units: 100_000,
    status: 'pending_payment', code: { value: SEED_DEFAULTS.pendingCashCodeDemo, status: 'pending', ttlMs: 30 * DAY_MS },
  });
  await ensureOrder({
    orderNumber: 'GFT-DEMO0013', customerId: omar, merchantSlug: 'souq-tech', productNameEn: 'Tech gift card', units: 500_000,
    status: 'pending_payment',
  });
  await ensureOrder({
    orderNumber: 'GFT-DEMO0014', customerId: omar, merchantSlug: 'bab-sharqi-grill', productNameEn: 'Bab Sharqi feast', units: 150_000,
    status: 'expired', code: { value: 'SEEDN-OLD22', status: 'expired', ttlMs: -2 * DAY_MS },
  });
  return created;
}
