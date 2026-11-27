import { and, eq, sql } from 'drizzle-orm';
import {
  ensureLedgerAccount,
  giftCardProducts,
  giftCards,
  merchantBranches,
  merchants,
  orders,
  postLedgerTransaction,
  partnerShops,
  partners,
  userRoles,
  users,
  type GiftyDatabase,
} from '@gifty/db';
import {
  cardCodeLastFour,
  encryptCardCode,
  encryptString,
  generateOrderNumber,
  hashCardCode,
  hashPassword,
  parseHexKey,
  type CardCodeKeyring,
} from '@gifty/domain';

/** Publicly documented, local-only credentials. The seed refuses to run outside local/testing. */
export const SEED_DEFAULTS = {
  merchantSlug: 'demo-cafe',
  partnerSlug: 'demo-exchange',
  shopCode: 'DAMASCUS-01',
  cashierEmail: 'cashier@demo-exchange.gifty.test',
  cashierPassword: 'Cashier#Local1234',
  cashierTotpSecret: 'JBSWY3DPEHPK3PXP',
  partnerAdminEmail: 'admin@demo-exchange.gifty.test',
  merchantBranchCode: 'DAMASCUS-01',
  merchantSecondBranchCode: 'ALEPPO-01',
  merchantCashierEmail: 'cashier@demo-cafe.gifty.test',
  merchantManagerEmail: 'manager@demo-cafe.gifty.test',
  merchantAdminEmail: 'admin@demo-cafe.gifty.test',
  merchantPassword: 'Merchant#Local1234',
  merchantTotpSecret: 'KRSXG5CTMVRXEZLU',
  /** Issued to the demo customer at seed time (50,000 SYP) so the merchant deduct flow can be tried at once. */
  demoCardCode: 'DEMK-2222-3333-4444',
  demoCardFaceMinor: 5_000_000n,
  /** Demo commission rates so settlements show a non-zero commission line (basis points). */
  merchantCommissionBps: 500,
  partnerCommissionBps: 200,
  customerPhone: '+963911111111',
  customerName: 'Demo Customer',
  /** SYP minor units: 1 SYP = 100 minor. */
  dailyCashLimitMinor: 500_000_000n,
  totalCashLimitMinor: 5_000_000_000n,
  /** Company admins: each needs its own authenticator entry; they approve each other's requests. */
  adminRequesterEmail: 'requester@admin.gifty.test',
  adminApproverEmail: 'approver@admin.gifty.test',
  adminPassword: 'Admin#Local1234',
  adminRequesterTotpSecret: 'MFRGGZDFMZTWQ2LK',
  adminApproverTotpSecret: 'ONSWG4TFOQYTEMZU',
} as const;

export interface SeedInput {
  readonly db: GiftyDatabase;
  readonly totpEncryptionKey: string;
  readonly appEnv: string;
  /** When given, an active demo card is issued to the demo customer (idempotent). */
  readonly cardSecrets?: { readonly pepper: string; readonly keyring: CardCodeKeyring };
}

export interface SeedResult {
  readonly merchantId: string;
  readonly partnerId: string;
  readonly shopId: string;
  readonly cashierId: string;
  readonly customerId: string;
  readonly productIds: readonly string[];
  readonly branchId: string;
  readonly secondBranchId: string;
  readonly merchantCashierId: string;
  readonly merchantManagerId: string;
  readonly merchantAdminId: string;
  readonly demoCardId: string | null;
  readonly adminRequesterId: string;
  readonly adminApproverId: string;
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
        commissionBps: SEED_DEFAULTS.merchantCommissionBps,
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
        commissionBps: SEED_DEFAULTS.partnerCommissionBps,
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

    const ensureBranch = async (code: string, nameAr: string, nameEn: string, city: string): Promise<string> => {
      const [existing] = await tx
        .select()
        .from(merchantBranches)
        .where(and(eq(merchantBranches.merchantId, merchant.id), eq(merchantBranches.code, code)))
        .limit(1);
      if (existing) return existing.id;
      const [created] = await tx
        .insert(merchantBranches)
        .values({ merchantId: merchant.id, code, nameAr, nameEn, city })
        .returning({ id: merchantBranches.id });
      if (!created) throw new Error('seed: branch missing');
      return created.id;
    };
    const branchId = await ensureBranch(SEED_DEFAULTS.merchantBranchCode, 'فرع دمشق', 'Damascus Branch', 'Damascus');
    const secondBranchId = await ensureBranch(
      SEED_DEFAULTS.merchantSecondBranchCode,
      'فرع حلب',
      'Aleppo Branch',
      'Aleppo',
    );

    const merchantPasswordHash = await hashPassword(SEED_DEFAULTS.merchantPassword);
    const merchantTotpEncrypted = encryptString(keyBytes, 1, SEED_DEFAULTS.merchantTotpSecret);
    const upsertMerchantStaff = async (
      email: string,
      displayName: string,
      role: 'merchant_cashier' | 'merchant_branch_manager' | 'merchant_admin',
      staffBranchId: string | null,
    ): Promise<string> => {
      await tx
        .insert(users)
        .values({
          realm: 'merchant_staff',
          email,
          displayName,
          passwordHash: merchantPasswordHash,
          totpEnabled: true,
          totpSecretEncrypted: merchantTotpEncrypted,
          preferredLocale: 'ar',
        })
        .onConflictDoUpdate({
          target: [users.realm, users.email],
          set: {
            passwordHash: merchantPasswordHash,
            totpEnabled: true,
            totpSecretEncrypted: merchantTotpEncrypted,
            updatedAt: sql`now()`,
          },
        });
      const [user] = await tx
        .select()
        .from(users)
        .where(sql`${users.realm} = 'merchant_staff' AND ${users.email} = ${email}`);
      if (!user) throw new Error('seed: merchant staff user missing');
      await tx.delete(userRoles).where(eq(userRoles.userId, user.id));
      await tx.insert(userRoles).values({
        userId: user.id,
        realm: 'merchant_staff',
        role,
        merchantId: merchant.id,
        branchId: staffBranchId,
      });
      return user.id;
    };
    const merchantCashierId = await upsertMerchantStaff(
      SEED_DEFAULTS.merchantCashierEmail,
      'Demo Merchant Cashier',
      'merchant_cashier',
      branchId,
    );
    const merchantManagerId = await upsertMerchantStaff(
      SEED_DEFAULTS.merchantManagerEmail,
      'Demo Branch Manager',
      'merchant_branch_manager',
      branchId,
    );
    const merchantAdminId = await upsertMerchantStaff(
      SEED_DEFAULTS.merchantAdminEmail,
      'Demo Merchant Admin',
      'merchant_admin',
      null,
    );

    let demoCardId: string | null = null;
    const product = products[0];
    if (input.cardSecrets && product) {
      const codeHash = hashCardCode(input.cardSecrets.pepper, SEED_DEFAULTS.demoCardCode);
      const [existingCard] = await tx.select().from(giftCards).where(eq(giftCards.codeHash, codeHash)).limit(1);
      if (existingCard) {
        demoCardId = existingCard.id;
      } else {
        const issuedAt = new Date();
        const face = SEED_DEFAULTS.demoCardFaceMinor;
        const [order] = await tx
          .insert(orders)
          .values({
            orderNumber: generateOrderNumber(),
            customerId: customer.id,
            productId: product.id,
            merchantId: merchant.id,
            amountMinor: face,
            currencyCode: 'SYP',
            status: 'paid',
            paymentMethod: 'partner_cash',
            paidAt: issuedAt,
          })
          .returning();
        if (!order) throw new Error('seed: order missing');
        const { encrypted, keyVersion } = encryptCardCode(input.cardSecrets.keyring, SEED_DEFAULTS.demoCardCode);
        const [card] = await tx
          .insert(giftCards)
          .values({
            orderId: order.id,
            ownerCustomerId: customer.id,
            merchantId: merchant.id,
            productId: product.id,
            codeHash,
            codeEncrypted: encrypted,
            codeKeyVersion: keyVersion,
            codeLast4: cardCodeLastFour(SEED_DEFAULTS.demoCardCode),
            status: 'active',
            faceValueMinor: face,
            balanceMinor: face,
            currencyCode: 'SYP',
            issuedAt,
            expiresAt: new Date(issuedAt.getTime() + product.validityDays * 86_400_000),
          })
          .returning({ id: giftCards.id });
        if (!card) throw new Error('seed: card missing');
        const clearing = await ensureLedgerAccount(tx, {
          code: 'PSP_CLEARING:SYP',
          name: 'Online payment clearing (stub PSP)',
          accountType: 'asset',
          currencyCode: 'SYP',
        });
        const liability = await ensureLedgerAccount(tx, {
          code: `GIFT_CARD_LIABILITY:${merchant.id}:SYP`,
          name: 'Outstanding gift-card balances',
          accountType: 'liability',
          currencyCode: 'SYP',
          merchantId: merchant.id,
        });
        await postLedgerTransaction(tx, {
          txType: 'card_issue',
          referenceType: 'gift_card',
          referenceId: card.id,
          currencyCode: 'SYP',
          description: 'Demo card issued by the local seed',
          createdByActorId: 'seed',
          createdByRealm: 'company_admin',
          lines: [
            { accountId: clearing, direction: 'debit', amountMinor: face, currencyCode: 'SYP' },
            { accountId: liability, direction: 'credit', amountMinor: face, currencyCode: 'SYP' },
          ],
        });
        demoCardId = card.id;
      }
    }

    // Two company admins so one can request a correction and the other approve it (maker-checker).
    const adminPasswordHash = await hashPassword(SEED_DEFAULTS.adminPassword);
    const upsertAdmin = async (
      email: string,
      displayName: string,
      role: 'company_operations' | 'company_finance',
      totpSecret: string,
    ): Promise<string> => {
      const adminTotp = encryptString(keyBytes, 1, totpSecret);
      await tx
        .insert(users)
        .values({
          realm: 'company_admin',
          email,
          displayName,
          passwordHash: adminPasswordHash,
          totpEnabled: true,
          totpSecretEncrypted: adminTotp,
          preferredLocale: 'ar',
        })
        .onConflictDoUpdate({
          target: [users.realm, users.email],
          set: {
            passwordHash: adminPasswordHash,
            totpEnabled: true,
            totpSecretEncrypted: adminTotp,
            updatedAt: sql`now()`,
          },
        });
      const [user] = await tx
        .select()
        .from(users)
        .where(sql`${users.realm} = 'company_admin' AND ${users.email} = ${email}`);
      if (!user) throw new Error('seed: admin user missing');
      await tx.delete(userRoles).where(eq(userRoles.userId, user.id));
      await tx.insert(userRoles).values({ userId: user.id, realm: 'company_admin', role });
      return user.id;
    };
    const adminRequesterId = await upsertAdmin(
      SEED_DEFAULTS.adminRequesterEmail,
      'مسؤول العمليات',
      'company_operations',
      SEED_DEFAULTS.adminRequesterTotpSecret,
    );
    const adminApproverId = await upsertAdmin(
      SEED_DEFAULTS.adminApproverEmail,
      'مسؤول المالية',
      'company_finance',
      SEED_DEFAULTS.adminApproverTotpSecret,
    );

    return {
      adminRequesterId,
      adminApproverId,
      merchantId: merchant.id,
      partnerId: partner.id,
      shopId: shop.id,
      cashierId,
      customerId: customer.id,
      productIds: products.map((p) => p.id),
      branchId,
      secondBranchId,
      merchantCashierId,
      merchantManagerId,
      merchantAdminId,
      demoCardId,
    };
  });
}
