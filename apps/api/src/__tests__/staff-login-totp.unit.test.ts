import { describe, expect, it, vi } from 'vitest';
import { encryptString, hashPassword, parseHexKey, totpCode } from '@gifty/domain';
import type { DatabaseHandle } from '@gifty/db';
import type { SmsProvider } from '@gifty/sms';
import { AuthService } from '../auth/auth.service';
import type { SessionService } from '../auth/session.service';
import type { AuditService } from '../common/audit.service';
import { ApiException } from '../common/errors';
import type { RateLimiter } from '../common/rate-limiter';
import { loadAppConfig } from '../config/app-config';

const LOCAL_KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
const FOREIGN_KEY = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';

function chainResult<T>(rows: T[]) {
  const terminal = {
    limit: async () => rows,
    for: async () => rows,
  };
  return {
    from: () => ({
      where: () => terminal,
    }),
  };
}

function mockLimiter(): RateLimiter {
  return {
    hit: vi.fn(async () => undefined),
    isBlocked: vi.fn(async () => false),
    record: vi.fn(async () => 1),
    once: vi.fn(async () => true),
    reset: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
  } as unknown as RateLimiter;
}

function testConfig(): ReturnType<typeof loadAppConfig> {
  return loadAppConfig({
    NODE_ENV: 'test',
    APP_ENV: 'local',
    DATABASE_URL: 'postgresql://gifty:dev@localhost:5432/gifty_test',
    REDIS_URL: 'redis://localhost:6379',
    TOTP_ENCRYPTION_KEY: LOCAL_KEY,
  });
}

describe('staff TOTP login', () => {
  it('maps decrypt/key failures to 401 INVALID_CREDENTIALS (not an unhandled 500)', async () => {
    const password = 'Merchant#Local1234';
    const totpSecret = 'KRSXG5CTMVRXEZLU';
    const foreign = parseHexKey(FOREIGN_KEY, 'FOREIGN');
    const user = {
      id: 'user-1',
      realm: 'merchant_staff',
      email: 'cashier@demo-cafe.gifty.test',
      status: 'active',
      displayName: 'Cashier',
      passwordHash: await hashPassword(password),
      totpEnabled: true,
      totpSecretEncrypted: encryptString(foreign, 1, totpSecret),
    };

    const db = {
      select: () => chainResult([user]),
      insert: () => ({ values: async () => undefined }),
      update: () => ({ set: () => ({ where: async () => undefined }) }),
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    };
    const sessions = { create: vi.fn() } as unknown as SessionService;
    const auth = new AuthService(
      { db } as unknown as DatabaseHandle,
      testConfig(),
      { mode: 'stub', name: 'stub', sendOtp: vi.fn() } as unknown as SmsProvider,
      sessions,
      mockLimiter(),
      { record: vi.fn(async () => undefined) } as unknown as AuditService,
    );

    try {
      await auth.merchantLogin(
        { email: user.email, password, totpCode: totpCode(totpSecret) },
        { correlationId: 'test', ipAddress: '127.0.0.1' },
      );
      expect.unreachable('expected ApiException');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiException);
      expect((error as ApiException).getStatus()).toBe(401);
      const body = (error as ApiException).getResponse() as { code: string };
      expect(body.code).toBe('INVALID_CREDENTIALS');
    }
    expect(sessions.create).not.toHaveBeenCalled();
  });

  it('signs in when the TOTP secret unwraps under the configured key (partner realm)', async () => {
    const password = 'Cashier#Local1234';
    const totpSecret = 'JBSWY3DPEHPK3PXP';
    const keyBytes = parseHexKey(LOCAL_KEY, 'TOTP_ENCRYPTION_KEY');
    const user = {
      id: 'user-2',
      realm: 'partner_staff',
      email: 'cashier@demo-exchange.gifty.test',
      status: 'active',
      displayName: 'Partner Cashier',
      passwordHash: await hashPassword(password),
      totpEnabled: true,
      totpSecretEncrypted: encryptString(keyBytes, 1, totpSecret),
    };
    const grant = {
      userId: user.id,
      realm: 'partner_staff',
      role: 'partner_cashier',
      partnerId: 'partner-1',
      shopId: 'shop-1',
      merchantId: null,
      branchId: null,
    };

    let selectCalls = 0;
    const db = {
      select: () => {
        selectCalls += 1;
        return chainResult(selectCalls === 1 ? [user] : [grant]);
      },
      insert: () => ({ values: async () => undefined }),
      update: () => ({ set: () => ({ where: async () => undefined }) }),
    };
    const sessions = {
      create: vi.fn(async () => ({
        token: 'session-token',
        expiresAt: new Date('2030-01-01T00:00:00.000Z'),
      })),
    } as unknown as SessionService;
    const auth = new AuthService(
      { db } as unknown as DatabaseHandle,
      testConfig(),
      { mode: 'stub', name: 'stub', sendOtp: vi.fn() } as unknown as SmsProvider,
      sessions,
      mockLimiter(),
      { record: vi.fn(async () => undefined) } as unknown as AuditService,
    );

    const session = await auth.partnerLogin(
      { email: user.email, password, totpCode: totpCode(totpSecret) },
      { correlationId: 'test', ipAddress: '127.0.0.1' },
    );
    expect(session.token).toBe('session-token');
    expect(session.user).toMatchObject({
      id: user.id,
      realm: 'partner_staff',
      role: 'partner_cashier',
      partnerId: 'partner-1',
      shopId: 'shop-1',
    });
    expect(sessions.create).toHaveBeenCalledOnce();
  });
});
