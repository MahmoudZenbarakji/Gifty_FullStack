import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import {
  auditLogs,
  giftCardProducts,
  merchantBranches,
  merchants,
  partnerShops,
  partners,
  userRoles,
  users,
  type GiftyDatabase,
} from '@gifty/db';
import { encryptString, generateTotpSecret, hashPassword, MAX_COMMISSION_BPS, parseHexKey } from '@gifty/domain';

export const ADMIN_ROLES = [
  'company_super_admin',
  'company_operations',
  'company_finance',
  'company_support',
  'company_risk_fraud',
  'company_auditor',
] as const;
export const MERCHANT_ROLES = ['merchant_admin', 'merchant_branch_manager', 'merchant_cashier'] as const;
export const PARTNER_ROLES = ['partner_admin', 'partner_shop_manager', 'partner_cashier'] as const;

export type AdminRole = (typeof ADMIN_ROLES)[number];
export type MerchantRole = (typeof MERCHANT_ROLES)[number];
export type PartnerRole = (typeof PARTNER_ROLES)[number];

export interface ProvisionContext {
  readonly db: GiftyDatabase;
  readonly totpEncryptionKey: string;
  readonly operator: string;
  readonly correlationId?: string;
}

export interface IssuedCredentials {
  readonly userId: string;
  readonly email: string;
  readonly role: string;
  readonly password: string;
  readonly totpSecret: string;
  readonly otpauthUri: string;
  readonly created: boolean;
}

export function generatePassword(): string {
  return randomBytes(18).toString('base64url');
}

function otpauthUri(email: string, secret: string): string {
  return `otpauth://totp/GIFTY:${encodeURIComponent(email)}?secret=${secret}&issuer=GIFTY&algorithm=SHA1&digits=6&period=30`;
}

async function audit(
  ctx: ProvisionContext,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await ctx.db.insert(auditLogs).values({
    correlationId: ctx.correlationId ?? randomUUID(),
    actorId: `provision-cli:${ctx.operator}`,
    actorRealm: 'company_admin',
    actorRole: 'system',
    action,
    targetType,
    targetId,
    outcome: 'success',
    metadataJson: metadata,
  });
}

interface StaffInput {
  readonly realm: 'company_admin' | 'merchant_staff' | 'partner_staff';
  readonly email: string;
  readonly displayName: string;
  readonly role: string;
  readonly merchantId?: string;
  readonly branchId?: string | null;
  readonly partnerId?: string;
  readonly shopId?: string | null;
  readonly reset: boolean;
}

async function issueStaff(ctx: ProvisionContext, input: StaffInput): Promise<IssuedCredentials> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new Error(`Invalid email address: ${input.email}`);
  }
  const [existing] = await ctx.db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.realm, input.realm), eq(users.email, email)))
    .limit(1);
  if (existing && !input.reset) {
    throw new Error(`User ${email} already exists in realm ${input.realm}; pass --reset to rotate credentials`);
  }

  const password = generatePassword();
  const totpSecret = generateTotpSecret();
  const passwordHash = await hashPassword(password);
  const totpSecretEncrypted = encryptString(parseHexKey(ctx.totpEncryptionKey, 'TOTP_ENCRYPTION_KEY'), 1, totpSecret);

  const userId = await ctx.db.transaction(async (tx) => {
    await tx
      .insert(users)
      .values({
        realm: input.realm,
        email,
        displayName: input.displayName,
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
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.realm, input.realm), eq(users.email, email)));
    if (!user) throw new Error('provision: user missing after upsert');
    await tx.delete(userRoles).where(eq(userRoles.userId, user.id));
    await tx.insert(userRoles).values({
      userId: user.id,
      realm: input.realm,
      role: input.role as never,
      merchantId: input.merchantId ?? null,
      branchId: input.branchId ?? null,
      partnerId: input.partnerId ?? null,
      shopId: input.shopId ?? null,
    });
    return user.id;
  });

  await audit(ctx, existing ? 'provision.credentials_reset' : 'provision.user_created', 'user', userId, {
    realm: input.realm,
    role: input.role,
    email,
  });
  return {
    userId,
    email,
    role: input.role,
    password,
    totpSecret,
    otpauthUri: otpauthUri(email, totpSecret),
    created: !existing,
  };
}

export async function provisionAdmin(
  ctx: ProvisionContext,
  input: { email: string; name: string; role: AdminRole; reset?: boolean },
): Promise<IssuedCredentials> {
  return issueStaff(ctx, {
    realm: 'company_admin',
    email: input.email,
    displayName: input.name,
    role: input.role,
    reset: input.reset ?? false,
  });
}

function validCommissionBps(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > MAX_COMMISSION_BPS) {
    throw new Error(`commission-bps must be an integer between 0 and ${MAX_COMMISSION_BPS}`);
  }
  return value;
}

export interface MerchantInput {
  readonly slug: string;
  readonly legalName: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly branchCode: string;
  readonly branchNameAr: string;
  readonly branchNameEn: string;
  readonly city: string;
  /** Platform commission in basis points on settled spend; leave unset to keep the current rate. */
  readonly commissionBps?: number;
}

export async function provisionMerchant(
  ctx: ProvisionContext,
  input: MerchantInput,
): Promise<{ merchantId: string; branchId: string }> {
  const result = await ctx.db.transaction(async (tx) => {
    await tx
      .insert(merchants)
      .values({
        slug: input.slug,
        legalName: input.legalName,
        displayNameAr: input.nameAr,
        displayNameEn: input.nameEn,
        ...(input.commissionBps === undefined ? {} : { commissionBps: validCommissionBps(input.commissionBps) }),
      })
      .onConflictDoNothing();
    if (input.commissionBps !== undefined) {
      await tx
        .update(merchants)
        .set({ commissionBps: validCommissionBps(input.commissionBps) })
        .where(eq(merchants.slug, input.slug));
    }
    const [merchant] = await tx.select().from(merchants).where(eq(merchants.slug, input.slug));
    if (!merchant) throw new Error('provision: merchant missing');
    const [existingBranch] = await tx
      .select()
      .from(merchantBranches)
      .where(and(eq(merchantBranches.merchantId, merchant.id), eq(merchantBranches.code, input.branchCode)))
      .limit(1);
    const branch =
      existingBranch ??
      (
        await tx
          .insert(merchantBranches)
          .values({
            merchantId: merchant.id,
            code: input.branchCode,
            nameAr: input.branchNameAr,
            nameEn: input.branchNameEn,
            city: input.city,
          })
          .returning()
      )[0];
    if (!branch) throw new Error('provision: branch missing');
    return { merchantId: merchant.id, branchId: branch.id };
  });
  await audit(ctx, 'provision.merchant_ensured', 'merchant', result.merchantId, {
    slug: input.slug,
    branchCode: input.branchCode,
    commissionBps: input.commissionBps ?? null,
  });
  return result;
}

export async function provisionMerchantStaff(
  ctx: ProvisionContext,
  input: {
    merchantSlug: string;
    email: string;
    name: string;
    role: MerchantRole;
    branchCode?: string;
    reset?: boolean;
  },
): Promise<IssuedCredentials> {
  const [merchant] = await ctx.db.select().from(merchants).where(eq(merchants.slug, input.merchantSlug));
  if (!merchant) throw new Error(`Unknown merchant slug: ${input.merchantSlug}`);
  let branchId: string | null = null;
  if (input.role !== 'merchant_admin') {
    if (!input.branchCode) throw new Error(`${input.role} requires --branch-code`);
    const [branch] = await ctx.db
      .select()
      .from(merchantBranches)
      .where(and(eq(merchantBranches.merchantId, merchant.id), eq(merchantBranches.code, input.branchCode)));
    if (!branch) throw new Error(`Unknown branch code: ${input.branchCode}`);
    branchId = branch.id;
  }
  return issueStaff(ctx, {
    realm: 'merchant_staff',
    email: input.email,
    displayName: input.name,
    role: input.role,
    merchantId: merchant.id,
    branchId,
    reset: input.reset ?? false,
  });
}

export interface ProductInput {
  readonly merchantSlug: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly fixedAmountsMinor: readonly string[];
  readonly allowCustomAmount: boolean;
  readonly minAmountMinor: bigint;
  readonly maxAmountMinor: bigint;
  readonly validityDays: number;
}

export async function provisionProduct(ctx: ProvisionContext, input: ProductInput): Promise<{ productId: string }> {
  const [merchant] = await ctx.db.select().from(merchants).where(eq(merchants.slug, input.merchantSlug));
  if (!merchant) throw new Error(`Unknown merchant slug: ${input.merchantSlug}`);
  if (input.minAmountMinor <= 0n || input.maxAmountMinor < input.minAmountMinor) {
    throw new Error('Amount bounds must satisfy 0 < min <= max');
  }
  const [product] = await ctx.db
    .insert(giftCardProducts)
    .values({
      merchantId: merchant.id,
      nameAr: input.nameAr,
      nameEn: input.nameEn,
      currencyCode: 'SYP',
      fixedAmountsJson: [...input.fixedAmountsMinor],
      allowCustomAmount: input.allowCustomAmount,
      minAmountMinor: input.minAmountMinor,
      maxAmountMinor: input.maxAmountMinor,
      validityDays: input.validityDays,
    })
    .returning({ id: giftCardProducts.id });
  if (!product) throw new Error('provision: product missing');
  await audit(ctx, 'provision.product_created', 'gift_card_product', product.id, { merchant: input.merchantSlug });
  return { productId: product.id };
}

export interface PartnerInput {
  readonly slug: string;
  readonly legalName: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly dailyCashLimitMinor: bigint;
  readonly totalCashLimitMinor: bigint;
  readonly shopCode: string;
  readonly shopNameAr: string;
  readonly shopNameEn: string;
  readonly city: string;
  readonly address: string;
  readonly openingHours: string;
  /** Commission in basis points withheld from remitted cash; leave unset to keep the current rate. */
  readonly commissionBps?: number;
}

export async function provisionPartner(
  ctx: ProvisionContext,
  input: PartnerInput,
): Promise<{ partnerId: string; shopId: string }> {
  const result = await ctx.db.transaction(async (tx) => {
    await tx
      .insert(partners)
      .values({
        slug: input.slug,
        legalName: input.legalName,
        displayNameAr: input.nameAr,
        displayNameEn: input.nameEn,
        dailyCashLimitMinor: input.dailyCashLimitMinor,
        totalCashLimitMinor: input.totalCashLimitMinor,
        ...(input.commissionBps === undefined ? {} : { commissionBps: validCommissionBps(input.commissionBps) }),
      })
      .onConflictDoNothing();
    if (input.commissionBps !== undefined) {
      await tx
        .update(partners)
        .set({ commissionBps: validCommissionBps(input.commissionBps) })
        .where(eq(partners.slug, input.slug));
    }
    const [partner] = await tx.select().from(partners).where(eq(partners.slug, input.slug));
    if (!partner) throw new Error('provision: partner missing');
    const [existingShop] = await tx
      .select()
      .from(partnerShops)
      .where(and(eq(partnerShops.partnerId, partner.id), eq(partnerShops.code, input.shopCode)))
      .limit(1);
    const shop =
      existingShop ??
      (
        await tx
          .insert(partnerShops)
          .values({
            partnerId: partner.id,
            code: input.shopCode,
            nameAr: input.shopNameAr,
            nameEn: input.shopNameEn,
            city: input.city,
            address: input.address,
            openingHours: input.openingHours,
          })
          .returning()
      )[0];
    if (!shop) throw new Error('provision: shop missing');
    return { partnerId: partner.id, shopId: shop.id };
  });
  await audit(ctx, 'provision.partner_ensured', 'partner', result.partnerId, {
    slug: input.slug,
    shopCode: input.shopCode,
    dailyCashLimitMinor: input.dailyCashLimitMinor.toString(),
    totalCashLimitMinor: input.totalCashLimitMinor.toString(),
    commissionBps: input.commissionBps ?? null,
  });
  return result;
}

export async function provisionPartnerStaff(
  ctx: ProvisionContext,
  input: {
    partnerSlug: string;
    email: string;
    name: string;
    role: PartnerRole;
    shopCode: string;
    reset?: boolean;
  },
): Promise<IssuedCredentials> {
  const [partner] = await ctx.db.select().from(partners).where(eq(partners.slug, input.partnerSlug));
  if (!partner) throw new Error(`Unknown partner slug: ${input.partnerSlug}`);
  const [shop] = await ctx.db
    .select()
    .from(partnerShops)
    .where(and(eq(partnerShops.partnerId, partner.id), eq(partnerShops.code, input.shopCode)));
  if (!shop) throw new Error(`Unknown shop code: ${input.shopCode}`);
  return issueStaff(ctx, {
    realm: 'partner_staff',
    email: input.email,
    displayName: input.name,
    role: input.role,
    partnerId: partner.id,
    shopId: shop.id,
    reset: input.reset ?? false,
  });
}
