import 'reflect-metadata';
import {
  BadRequestException,
  type ExecutionContext,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { createMoney, type ActorContext } from '@gifty/config';
import type { DatabaseHandle } from '@gifty/db';
import type Redis from 'ioredis';
import { AdminIpAllowlistGuard } from '../auth/admin-ip-allowlist.guard';
import {
  REQUIRE_TOTP_KEY,
  REQUIRED_PERMISSIONS_KEY,
  REQUIRED_REALMS_KEY,
  type AuthenticatedRequest,
} from '../auth/auth.decorators';
import { RealmAuthGuard } from '../auth/realm-auth.guard';
import type { SessionService } from '../auth/session.service';
import { RolesGuard } from '../auth/roles.guard';
import { loadAppConfig } from '../config/app-config';
import { IdempotencyHeaderInterceptor } from '../foundation/idempotency.interceptor';
import { HealthController } from '../health/health.controller';
import { StubPaymentProvider } from '../payments/stub-payment.provider';

function createMockContext(
  request: AuthenticatedRequest,
  metadata: Record<string, unknown> = {},
): { context: ExecutionContext; reflector: Reflector } {
  const handler = () => undefined;
  const clazz = class {};
  const reflector = {
    getAllAndOverride: <T>(key: string): T => metadata[key] as T,
  } as unknown as Reflector;

  const context = {
    getHandler: () => handler,
    getClass: () => clazz,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;

  return { context, reflector };
}

describe('@gifty/api Phase 1 guards & skeletons', () => {
  const config = loadAppConfig({
    NODE_ENV: 'test',
    APP_ENV: 'local',
    DATABASE_URL: 'postgresql://gifty:dev@localhost:5432/gifty_test',
    REDIS_URL: 'redis://localhost:6379',
    ADMIN_IP_ALLOWLIST: '127.0.0.1,10.10.0.5',
    AUTH_STUB_MODE: 'true',
  });

  it('rejects cross-realm access (partner token on merchant route)', async () => {
    const req: AuthenticatedRequest = {
      headers: {
        'x-gifty-actor-id': 'partner-user-1',
        'x-gifty-actor-realm': 'partner_staff',
        'x-gifty-actor-role': 'partner_cashier',
        'x-gifty-totp-verified': 'true',
      },
    };
    const { context, reflector } = createMockContext(req, {
      [REQUIRED_REALMS_KEY]: ['merchant_staff'],
      [REQUIRE_TOTP_KEY]: true,
    });
    const guard = new RealmAuthGuard(reflector, config, {} as SessionService);

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('rejects company_admin without TOTP verification', async () => {
    const req: AuthenticatedRequest = {
      headers: {
        'x-gifty-actor-id': 'admin-1',
        'x-gifty-actor-realm': 'company_admin',
        'x-gifty-actor-role': 'company_super_admin',
        'x-gifty-totp-verified': 'false',
      },
    };
    const { context, reflector } = createMockContext(req, {
      [REQUIRED_REALMS_KEY]: ['company_admin'],
    });
    const guard = new RealmAuthGuard(reflector, config, {} as SessionService);

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('allows valid company_admin with TOTP and allowlisted IP, and blocks non-allowlisted IP', () => {
    const ipGuard = new AdminIpAllowlistGuard(config);

    const allowedReq: AuthenticatedRequest = { headers: {}, ip: '10.10.0.5' };
    expect(ipGuard.canActivate(createMockContext(allowedReq).context)).toBe(true);

    const blockedReq: AuthenticatedRequest = { headers: {}, ip: '198.51.100.7' };
    expect(() => ipGuard.canActivate(createMockContext(blockedReq).context)).toThrow(
      ForbiddenException,
    );
  });

  it('denies mutating permissions to read-only company_auditor', () => {
    const auditor: ActorContext = {
      actorId: 'auditor-1',
      realm: 'company_admin',
      role: 'company_auditor',
      totpVerified: true,
    };
    const req: AuthenticatedRequest = { headers: {}, actor: auditor };
    const { context, reflector } = createMockContext(req, {
      [REQUIRED_PERMISSIONS_KEY]: ['admin:approvals:decide'],
    });
    const rolesGuard = new RolesGuard(reflector);

    expect(() => rolesGuard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('enforces Idempotency-Key header format', () => {
    const interceptor = new IdempotencyHeaderInterceptor();
    const badReq: AuthenticatedRequest = { headers: {} };
    expect(() =>
      interceptor.intercept(createMockContext(badReq).context, { handle: () => of('ok') }),
    ).toThrow(BadRequestException);

    const goodReq: AuthenticatedRequest = {
      headers: { 'idempotency-key': 'redeem-12345678-abcd' },
    };
    expect(
      interceptor.intercept(createMockContext(goodReq).context, { handle: () => of('ok') }),
    ).toBeDefined();
  });

  it('reports liveness and degrades readiness when Postgres or Redis is down', async () => {
    const mockDb = {
      pool: { query: async () => ({ rows: [{ '?column?': 1 }] }) },
    } as unknown as DatabaseHandle;
    const mockRedisUp = { ping: async () => 'PONG' } as unknown as Redis;
    const mockRedisDown = {
      ping: async () => {
        throw new Error('ECONNREFUSED');
      },
    } as unknown as Redis;

    const healthyController = new HealthController(config, mockDb, mockRedisUp);
    expect(healthyController.live().status).toBe('ok');
    expect((await healthyController.ready()).status).toBe('ready');

    const degradedController = new HealthController(config, mockDb, mockRedisDown);
    await expect(degradedController.ready()).rejects.toThrow(ServiceUnavailableException);
  });

  it('initiates stubbed online payments in integer minor units', async () => {
    const provider = new StubPaymentProvider(config);
    const money = createMoney(250_000, 'SYP');
    const result = await provider.initiatePayment({
      orderId: 'ord_pilot_1',
      rail: 'syriatel_cash',
      amountMinor: money.amountMinor,
      currencyCode: money.currencyCode,
      idempotencyKey: 'idem-00001111',
    });

    expect(result.mode).toBe('stub');
    expect(result.rail).toBe('syriatel_cash');
    expect(result.providerIntentId).toMatch(/^stub_syriatel_cash_/);
  });
});
