import { randomBytes, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import Redis from 'ioredis';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  giftCardProducts,
  giftCards,
  merchantBranches,
  merchants,
  orders,
  partnerShops,
  partners,
  postLedgerTransaction,
  ensureLedgerAccount,
  userRoles,
  users,
} from '@gifty/db';
import { createTestDatabase, type TestDatabase } from '@gifty/db/testing';
import {
  cardCodeLastFour,
  encryptCardCode,
  encryptString,
  generateCardCode,
  generateOrderNumber,
  generateTotpSecret,
  hashCardCode,
  hashPassword,
  parseHexKey,
  totpCode,
} from '@gifty/domain';
import { createApp } from '../bootstrap';
import { APP_CONFIG_TOKEN, loadAppConfig, type AppConfig } from '../config/app-config';
import { seedDatabase, SEED_DEFAULTS, type SeedResult } from '../seed/seed';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely-typed JSON bodies in tests
export interface ApiResponse<T = any> {
  readonly status: number;
  readonly body: T;
  readonly headers: Record<string, unknown>;
}

export interface Harness {
  readonly app: NestFastifyApplication;
  readonly db: TestDatabase;
  readonly config: AppConfig;
  readonly seed: SeedResult;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely-typed JSON bodies in tests
  api<T = any>(
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    options?: { token?: string; body?: unknown; headers?: Record<string, string>; rawBody?: string },
  ): Promise<ApiResponse<T>>;
  customerLogin(phone?: string): Promise<{ token: string; userId: string; phone: string }>;
  partnerLogin(email: string, password: string, totpSecret: string): Promise<ApiResponse>;
  createPartnerStaff(input: {
    partnerId: string;
    shopId: string | null;
    role?: 'partner_cashier' | 'partner_admin';
  }): Promise<{ email: string; password: string; totpSecret: string; userId: string }>;
  createPartner(input: { dailyLimitMinor: bigint; totalLimitMinor: bigint }): Promise<{ partnerId: string; shopId: string }>;
  staffToken(input?: { partnerId: string; shopId: string | null }): Promise<string>;
  merchantLogin(email: string, password: string, totpSecret: string): Promise<ApiResponse>;
  createMerchantStaff(input: {
    merchantId: string;
    branchId: string | null;
    role?: 'merchant_cashier' | 'merchant_branch_manager' | 'merchant_admin';
  }): Promise<{ email: string; password: string; totpSecret: string; userId: string }>;
  merchantToken(input?: {
    merchantId: string;
    branchId: string | null;
    role?: 'merchant_cashier' | 'merchant_branch_manager' | 'merchant_admin';
  }): Promise<string>;
  createMerchant(): Promise<{ merchantId: string; branchId: string; productId: string }>;
  adminLogin(
    email: string,
    password: string,
    totpSecret: string,
    headers?: Record<string, string>,
  ): Promise<ApiResponse>;
  createAdminStaff(
    role?: 'company_super_admin' | 'company_operations' | 'company_finance' | 'company_support' | 'company_auditor',
  ): Promise<{ email: string; password: string; totpSecret: string; userId: string }>;
  adminToken(
    role?: 'company_super_admin' | 'company_operations' | 'company_finance' | 'company_support' | 'company_auditor',
  ): Promise<{ token: string; userId: string }>;
  issueCard(input: {
    merchantId?: string;
    productId?: string;
    amountMinor?: bigint;
    ownerId?: string;
    expiresAt?: Date;
  }): Promise<{ cardId: string; code: string; ownerId: string }>;
  stop(): Promise<void>;
}

let phoneCounter = Math.floor(Math.random() * 9_000_000) + 1_000_000;

export function randomSyrianPhone(): string {
  phoneCounter += 1;
  return `+9639${String(phoneCounter).padStart(8, '0').slice(-8)}`;
}

export function idemKey(prefix = 'test'): string {
  return `${prefix}-${randomUUID()}`;
}

function testRedisUrl(): string {
  const url = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  url.pathname = '/15';
  return url.toString();
}

export async function startHarness(envOverrides: Record<string, string> = {}): Promise<Harness> {
  const db = await createTestDatabase();
  const redisUrl = testRedisUrl();
  const redis = new Redis(redisUrl);
  await redis.flushdb();
  redis.disconnect();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    APP_ENV: 'local',
    DATABASE_URL: db.url,
    REDIS_URL: redisUrl,
    AUTH_STUB_MODE: 'false',
    OTP_EXPOSE_DEV_CODE: 'true',
    ENABLE_SWAGGER: 'false',
    SMS_PROVIDER: 'stub',
    SMS_OTP_RESEND_COOLDOWN_SECONDS: '0',
    SMS_OTP_GLOBAL_HOURLY_LIMIT: '0',
    SMS_OTP_DAILY_LIMIT_PER_DESTINATION: '0',
    ...envOverrides,
  });
  // Bootstrap values for seed/CORS; Nest DI loads its own AppConfig via InfraModule.
  const bootConfig = loadAppConfig(process.env);
  const app = await createApp(bootConfig, { quietLogs: true });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  // Prefer the Nest-injected instance so tests that mutate secrets (TOTP key, etc.) hit AuthService.
  const config = app.get<AppConfig>(APP_CONFIG_TOKEN);

  const seed = await seedDatabase({
    db: db.db,
    totpEncryptionKey: config.secrets.totpEncryptionKey,
    appEnv: config.env.APP_ENV,
    cardSecrets: { pepper: config.secrets.cardCodePepper, keyring: config.secrets.cardCodeKeyring },
  });

  const api: Harness['api'] = async (method, url, options = {}) => {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    let payload: string | undefined = options.rawBody;
    if (payload === undefined && options.body !== undefined) payload = JSON.stringify(options.body);
    if (payload !== undefined) headers['content-type'] = 'application/json';
    const response = await app.getHttpAdapter().getInstance().inject({ method, url, headers, payload });
    let body: unknown = response.body;
    try {
      body = response.body ? JSON.parse(response.body) : undefined;
    } catch {
      body = response.body;
    }
    return { status: response.statusCode, body: body as never, headers: response.headers };
  };

  const keyBytes = parseHexKey(config.secrets.totpEncryptionKey, 'TOTP_ENCRYPTION_KEY');

  const harness: Harness = {
    app,
    db,
    config,
    seed,
    api,
    async customerLogin(phone = randomSyrianPhone()) {
      const requested = await api('POST', '/auth/otp/request', { body: { channel: 'sms', destination: phone } });
      if (requested.status !== 200 && requested.status !== 201) {
        throw new Error(`otp request failed: ${requested.status} ${JSON.stringify(requested.body)}`);
      }
      const verified = await api('POST', '/auth/otp/verify', {
        body: { channel: 'sms', destination: phone, code: requested.body.devCode, displayName: 'Test Customer' },
      });
      if (verified.status !== 200 && verified.status !== 201) {
        throw new Error(`otp verify failed: ${verified.status} ${JSON.stringify(verified.body)}`);
      }
      return { token: verified.body.token, userId: verified.body.user.id, phone };
    },
    partnerLogin(email, password, totpSecret) {
      return api('POST', '/auth/partner/login', { body: { email, password, totpCode: totpCode(totpSecret) } });
    },
    async createPartnerStaff({ partnerId, shopId, role = 'partner_cashier' }) {
      const email = `staff-${randomBytes(5).toString('hex')}@partner.gifty.test`;
      const password = `Pw-${randomBytes(9).toString('hex')}`;
      const totpSecret = generateTotpSecret();
      const [user] = await db.db
        .insert(users)
        .values({
          realm: 'partner_staff',
          email,
          displayName: 'Staff',
          passwordHash: await hashPassword(password),
          totpEnabled: true,
          totpSecretEncrypted: encryptString(keyBytes, 1, totpSecret),
        })
        .returning();
      if (!user) throw new Error('staff insert failed');
      await db.db.insert(userRoles).values({ userId: user.id, realm: 'partner_staff', role, partnerId, shopId });
      return { email, password, totpSecret, userId: user.id };
    },
    async createPartner({ dailyLimitMinor, totalLimitMinor }) {
      const slug = `partner-${randomBytes(4).toString('hex')}`;
      const [partner] = await db.db
        .insert(partners)
        .values({
          slug,
          legalName: slug,
          displayNameAr: slug,
          displayNameEn: slug,
          dailyCashLimitMinor: dailyLimitMinor,
          totalCashLimitMinor: totalLimitMinor,
        })
        .returning();
      if (!partner) throw new Error('partner insert failed');
      const [shop] = await db.db
        .insert(partnerShops)
        .values({ partnerId: partner.id, code: 'S1', nameAr: 's', nameEn: 's', city: 'Damascus' })
        .returning();
      if (!shop) throw new Error('shop insert failed');
      return { partnerId: partner.id, shopId: shop.id };
    },
    async staffToken(input) {
      const scope = input ?? { partnerId: seed.partnerId, shopId: seed.shopId };
      const staff = await harness.createPartnerStaff(scope);
      const login = await harness.partnerLogin(staff.email, staff.password, staff.totpSecret);
      if (login.status !== 200 && login.status !== 201) {
        throw new Error(`partner login failed: ${login.status} ${JSON.stringify(login.body)}`);
      }
      return login.body.token;
    },
    merchantLogin(email, password, totpSecret) {
      return api('POST', '/auth/merchant/login', { body: { email, password, totpCode: totpCode(totpSecret) } });
    },
    async createMerchantStaff({ merchantId, branchId, role = 'merchant_cashier' }) {
      const email = `staff-${randomBytes(5).toString('hex')}@merchant.gifty.test`;
      const password = `Pw-${randomBytes(9).toString('hex')}`;
      const totpSecret = generateTotpSecret();
      const [user] = await db.db
        .insert(users)
        .values({
          realm: 'merchant_staff',
          email,
          displayName: 'Merchant Staff',
          passwordHash: await hashPassword(password),
          totpEnabled: true,
          totpSecretEncrypted: encryptString(keyBytes, 1, totpSecret),
        })
        .returning();
      if (!user) throw new Error('merchant staff insert failed');
      await db.db.insert(userRoles).values({ userId: user.id, realm: 'merchant_staff', role, merchantId, branchId });
      return { email, password, totpSecret, userId: user.id };
    },
    async merchantToken(input) {
      const scope = input ?? { merchantId: seed.merchantId, branchId: seed.branchId };
      const staff = await harness.createMerchantStaff(scope);
      const login = await harness.merchantLogin(staff.email, staff.password, staff.totpSecret);
      if (login.status !== 200 && login.status !== 201) {
        throw new Error(`merchant login failed: ${login.status} ${JSON.stringify(login.body)}`);
      }
      return login.body.token;
    },
    async createMerchant() {
      const slug = `merchant-${randomBytes(4).toString('hex')}`;
      const [merchant] = await db.db
        .insert(merchants)
        .values({ slug, legalName: slug, displayNameAr: slug, displayNameEn: slug })
        .returning();
      if (!merchant) throw new Error('merchant insert failed');
      const [branch] = await db.db
        .insert(merchantBranches)
        .values({ merchantId: merchant.id, code: 'B1', nameAr: 'b', nameEn: 'b', city: 'Damascus' })
        .returning();
      const [product] = await db.db
        .insert(giftCardProducts)
        .values({
          merchantId: merchant.id,
          nameAr: slug,
          nameEn: slug,
          currencyCode: 'SYP',
          minAmountMinor: 1_000_000n,
          maxAmountMinor: 100_000_000n,
        })
        .returning();
      if (!branch || !product) throw new Error('merchant fixtures insert failed');
      return { merchantId: merchant.id, branchId: branch.id, productId: product.id };
    },
    adminLogin(email, password, totpSecret, headers) {
      return api('POST', '/auth/admin/login', { body: { email, password, totpCode: totpCode(totpSecret) }, headers });
    },
    async createAdminStaff(role = 'company_operations') {
      const email = `admin-${randomBytes(5).toString('hex')}@admin.gifty.test`;
      const password = `Pw-${randomBytes(9).toString('hex')}`;
      const totpSecret = generateTotpSecret();
      const [user] = await db.db
        .insert(users)
        .values({
          realm: 'company_admin',
          email,
          displayName: `Admin ${role}`,
          passwordHash: await hashPassword(password),
          totpEnabled: true,
          totpSecretEncrypted: encryptString(keyBytes, 1, totpSecret),
        })
        .returning();
      if (!user) throw new Error('admin insert failed');
      await db.db.insert(userRoles).values({ userId: user.id, realm: 'company_admin', role });
      return { email, password, totpSecret, userId: user.id };
    },
    async adminToken(role = 'company_operations') {
      const staff = await harness.createAdminStaff(role);
      const login = await harness.adminLogin(staff.email, staff.password, staff.totpSecret);
      if (login.status !== 200 && login.status !== 201) {
        throw new Error(`admin login failed: ${login.status} ${JSON.stringify(login.body)}`);
      }
      return { token: login.body.token as string, userId: staff.userId };
    },
    async issueCard({ merchantId = seed.merchantId, productId, amountMinor = 10_000_000n, ownerId, expiresAt }) {
      const owner = ownerId ?? seed.customerId;
      const [product] = productId
        ? await db.db.select().from(giftCardProducts).where(eq(giftCardProducts.id, productId))
        : await db.db.select().from(giftCardProducts).where(eq(giftCardProducts.merchantId, merchantId)).limit(1);
      if (!product) throw new Error('no product for card issuance');
      const code = generateCardCode();
      const issuedAt = new Date();
      const [order] = await db.db
        .insert(orders)
        .values({
          orderNumber: generateOrderNumber(),
          customerId: owner,
          productId: product.id,
          merchantId,
          amountMinor,
          currencyCode: 'SYP',
          status: 'paid',
          paymentMethod: 'partner_cash',
          paidAt: issuedAt,
        })
        .returning();
      if (!order) throw new Error('order insert failed');
      const { encrypted, keyVersion } = encryptCardCode(config.secrets.cardCodeKeyring, code);
      const [card] = await db.db
        .insert(giftCards)
        .values({
          orderId: order.id,
          ownerCustomerId: owner,
          merchantId,
          productId: product.id,
          codeHash: hashCardCode(config.secrets.cardCodePepper, code),
          codeEncrypted: encrypted,
          codeKeyVersion: keyVersion,
          codeLast4: cardCodeLastFour(code),
          faceValueMinor: amountMinor,
          balanceMinor: amountMinor,
          currencyCode: 'SYP',
          issuedAt,
          expiresAt: expiresAt ?? new Date(issuedAt.getTime() + 365 * 86_400_000),
        })
        .returning();
      if (!card) throw new Error('card insert failed');
      const clearing = await ensureLedgerAccount(db.db, {
        code: 'PSP_CLEARING:SYP',
        name: 'Online payment clearing (stub PSP)',
        accountType: 'asset',
        currencyCode: 'SYP',
      });
      const liability = await ensureLedgerAccount(db.db, {
        code: `GIFT_CARD_LIABILITY:${merchantId}:SYP`,
        name: 'Outstanding gift-card balances',
        accountType: 'liability',
        currencyCode: 'SYP',
        merchantId,
      });
      await postLedgerTransaction(db.db, {
        txType: 'card_issue',
        referenceType: 'gift_card',
        referenceId: card.id,
        currencyCode: 'SYP',
        description: 'Test card issuance',
        createdByActorId: 'test',
        createdByRealm: 'company_admin',
        lines: [
          { accountId: clearing, direction: 'debit', amountMinor, currencyCode: 'SYP' },
          { accountId: liability, direction: 'credit', amountMinor, currencyCode: 'SYP' },
        ],
      });
      return { cardId: card.id, code, ownerId: owner };
    },
    async stop() {
      await app.close();
      await db.drop();
    },
  };
  return harness;
}

export { SEED_DEFAULTS };
