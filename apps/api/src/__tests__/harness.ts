import { randomBytes, randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { partnerShops, partners, userRoles, users } from '@gifty/db';
import { createTestDatabase, type TestDatabase } from '@gifty/db/testing';
import {
  encryptString,
  generateTotpSecret,
  hashPassword,
  parseHexKey,
  totpCode,
} from '@gifty/domain';
import { createApp } from '../bootstrap';
import { loadAppConfig, type AppConfig } from '../config/app-config';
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
    method: 'GET' | 'POST',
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

export async function startHarness(): Promise<Harness> {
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
  });
  const config = loadAppConfig(process.env);
  const app = await createApp(config, { quietLogs: true });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  const seed = await seedDatabase({
    db: db.db,
    totpEncryptionKey: config.secrets.totpEncryptionKey,
    appEnv: config.env.APP_ENV,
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
    async stop() {
      await app.close();
      await db.drop();
    },
  };
  return harness;
}

export { SEED_DEFAULTS };
