import { eq, sql } from 'drizzle-orm';
import {
  giftCardProducts,
  merchants,
  partnerShops,
  partners,
  userRoles,
  users,
  type GiftyDatabase,
} from '@gifty/db';
import { encryptString, hashPassword, parseHexKey } from '@gifty/domain';

/** Publicly documented, local-only credentials. The seed refuses to run outside local/testing. */
export const SEED_DEFAULTS = {
  merchantSlug: 'demo-cafe',
  partnerSlug: 'demo-exchange',
  shopCode: 'DAMASCUS-01',
  cashierEmail: 'cashier@demo-exchange.gifty.test',
  cashierPassword: 'Cashier#Local1234',
  cashierTotpSecret: 'JBSWY3DPEHPK3PXP',
  partnerAdminEmail: 'admin@demo-exchange.gifty.test',
  customerPhone: '+963911111111',
  customerName: 'Demo Customer',
  /** SYP minor units: 1 SYP = 100 minor. */
  dailyCashLimitMinor: 500_000_000n,
  totalCashLimitMinor: 5_000_000_000n,
} as const;

export interface SeedInput {
  readonly db: GiftyDatabase;
  readonly totpEncryptionKey: string;
  readonly appEnv: string;
}

export interface SeedResult {
  readonly merchantId: string;
  readonly partnerId: string;
  readonly shopId: string;
  readonly cashierId: string;
  readonly customerId: string;
  readonly productIds: readonly string[];
}

export async function seedDatabase(input: SeedInput): Promise<SeedResult> {
  if (input.appEnv !== 'local' && input.appEnv !== 'testing') {
    throw new Error('Seeding is only allowed when APP_ENV is local or testing');
  }
  const { db } = input;

  return db.transaction(async (tx) => {
    await tx
      .insert(merchants)
      .values({
        slug: SEED_DEFAULTS.merchantSlug,
        legalName: 'Demo Cafe LLC',
        displayNameAr: 'مقهى ديمو',
        displayNameEn: 'Demo Cafe',
      })
      .onConflictDoNothing();
    const [merchant] = await tx.select().from(merchants).where(eq(merchants.slug, SEED_DEFAULTS.merchantSlug));
    if (!merchant) throw new Error('seed: merchant missing');

    await tx
      .insert(partners)
      .values({
        slug: SEED_DEFAULTS.partnerSlug,
        legalName: 'Demo Exchange Co',
        displayNameAr: 'ديمو للصرافة',
        displayNameEn: 'Demo Exchange',
        dailyCashLimitMinor: SEED_DEFAULTS.dailyCashLimitMinor,
        totalCashLimitMinor: SEED_DEFAULTS.totalCashLimitMinor,
      })
      .onConflictDoNothing();
    const [partner] = await tx.select().from(partners).where(eq(partners.slug, SEED_DEFAULTS.partnerSlug));
    if (!partner) throw new Error('seed: partner missing');

    const [existingShop] = await tx
      .select()
      .from(partnerShops)
      .where(eq(partnerShops.partnerId, partner.id))
      .limit(1);
    const shop =
      existingShop ??
      (
        await tx
          .insert(partnerShops)
          .values({
            partnerId: partner.id,
            code: SEED_DEFAULTS.shopCode,
            nameAr: 'فرع دمشق - الميدان',
            nameEn: 'Damascus - Midan Branch',
            city: 'Damascus',
            address: 'Al-Midan, Damascus',
            openingHours: '09:00-20:00',
          })
          .returning()
      )[0];
    if (!shop) throw new Error('seed: shop missing');

    const existingProducts = await tx
      .select()
      .from(giftCardProducts)
      .where(eq(giftCardProducts.merchantId, merchant.id));
    if (existingProducts.length === 0) {
      await tx.insert(giftCardProducts).values([
        {
          merchantId: merchant.id,
          nameAr: 'بطاقة هدية مقهى ديمو',
          nameEn: 'Demo Cafe gift card',
          descriptionAr: 'استخدمها في أي فرع من فروع مقهى ديمو',
          descriptionEn: 'Redeemable at any Demo Cafe branch',
          currencyCode: 'SYP',
          fixedAmountsJson: ['5000000', '10000000', '25000000'],
          allowCustomAmount: true,
          minAmountMinor: 1_000_000n,
          maxAmountMinor: 100_000_000n,
          validityDays: 365,
        },
      ]);
    }
    const products = await tx.select().from(giftCardProducts).where(eq(giftCardProducts.merchantId, merchant.id));

    const keyBytes = parseHexKey(input.totpEncryptionKey, 'TOTP_ENCRYPTION_KEY');
    const passwordHash = await hashPassword(SEED_DEFAULTS.cashierPassword);
    const totpSecretEncrypted = encryptString(keyBytes, 1, SEED_DEFAULTS.cashierTotpSecret);

    const upsertStaff = async (
      email: string,
      displayName: string,
      role: 'partner_cashier' | 'partner_admin',
      shopId: string | null,
    ): Promise<string> => {
      await tx
        .insert(users)
        .values({
          realm: 'partner_staff',
          email,
          displayName,
          passwordHash,
          totpEnabled: true,
          totpSecretEncrypted,
          preferredLocale: 'ar',
        })
        .onConflictDoUpdate({
          target: [users.realm, users.email],
          set: { passwordHash, totpEnabled: true, totpSecretEncrypted, updatedAt: sql`now()` },
        });
      const [user] = await tx
        .select()
        .from(users)
        .where(sql`${users.realm} = 'partner_staff' AND ${users.email} = ${email}`);
      if (!user) throw new Error('seed: staff user missing');
      await tx.delete(userRoles).where(eq(userRoles.userId, user.id));
      await tx.insert(userRoles).values({
        userId: user.id,
        realm: 'partner_staff',
        role,
        partnerId: partner.id,
        shopId,
      });
      return user.id;
    };

    const cashierId = await upsertStaff(SEED_DEFAULTS.cashierEmail, 'Demo Cashier', 'partner_cashier', shop.id);
    await upsertStaff(SEED_DEFAULTS.partnerAdminEmail, 'Demo Partner Admin', 'partner_admin', shop.id);

    await tx
      .insert(users)
      .values({
        realm: 'customer',
        phone: SEED_DEFAULTS.customerPhone,
        displayName: SEED_DEFAULTS.customerName,
        preferredLocale: 'ar',
      })
      .onConflictDoNothing();
    const [customer] = await tx
      .select()
      .from(users)
      .where(sql`${users.realm} = 'customer' AND ${users.phone} = ${SEED_DEFAULTS.customerPhone}`);
    if (!customer) throw new Error('seed: customer missing');

    return {
      merchantId: merchant.id,
      partnerId: partner.id,
      shopId: shop.id,
      cashierId,
      customerId: customer.id,
      productIds: products.map((p) => p.id),
    };
  });
}
