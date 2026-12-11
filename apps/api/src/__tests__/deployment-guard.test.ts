import { describe, expect, it } from 'vitest';
import { loadAppConfig } from '../config/app-config';
import { findDeploymentProblems } from '../config/deployment-guard';

const hex = (seed: string) => seed.repeat(64).slice(0, 64);

function productionEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    APP_ENV: 'production',
    DATABASE_URL: 'postgresql://gifty_app:s3cure-Runtime-Password-42@postgres:5432/gifty_prod',
    REDIS_URL: 'redis://redis:6379',
    CORS_ORIGINS: 'https://gifty.example,https://merchant.gifty.example',
    ADMIN_IP_ALLOWLIST: '203.0.113.0/24',
    CARD_CODE_HMAC_PEPPER: hex('a1'),
    CARD_CODE_ENCRYPTION_KEY: hex('b2'),
    TOTP_ENCRYPTION_KEY: hex('c3'),
    SESSION_HMAC_SECRET: hex('d4'),
    OTP_HMAC_SECRET: hex('e5'),
    PAYMENT_WEBHOOK_SECRET: hex('f6'),
    ...overrides,
  };
}

describe('deployment configuration guard', () => {
  it('accepts a complete production configuration', () => {
    expect(() => loadAppConfig(productionEnv())).not.toThrow();
  });

  it('does not constrain local development', () => {
    expect(findDeploymentProblems({ ...baseInput(), env: { ...baseInput().env, APP_ENV: 'local' } })).toEqual([]);
  });

  it('refuses development fallbacks outside local, including the testing server', () => {
    for (const appEnv of ['testing', 'staging', 'production']) {
      expect(() => loadAppConfig(productionEnv({ APP_ENV: appEnv, SESSION_HMAC_SECRET: '' }))).toThrow(
        /SESSION_HMAC_SECRET must be set/,
      );
    }
  });

  it('rejects short, reused and publicly known secrets without echoing values', () => {
    const shortSecret = () => loadAppConfig(productionEnv({ OTP_HMAC_SECRET: 'too-short' }));
    expect(shortSecret).toThrow(/OTP_HMAC_SECRET must be at least 32 characters/);

    const reused = () => loadAppConfig(productionEnv({ OTP_HMAC_SECRET: hex('d4') }));
    expect(reused).toThrow(/must differ from SESSION_HMAC_SECRET/);

    const known = () =>
      loadAppConfig(productionEnv({ SESSION_HMAC_SECRET: 'local-dev-only-session-hmac-secret-do-not-use-elsewhere' }));
    expect(known).toThrow(/publicly known development value/);
    try {
      shortSecret();
    } catch (error) {
      expect((error as Error).message).not.toContain('too-short');
    }
  });

  it('requires https CORS origins and a bounded admin allowlist', () => {
    expect(() => loadAppConfig(productionEnv({ CORS_ORIGINS: 'http://gifty.example' }))).toThrow(/https origin/);
    expect(() => loadAppConfig(productionEnv({ CORS_ORIGINS: '*' }))).toThrow(/https origin/);
    expect(() => loadAppConfig(productionEnv({ ADMIN_IP_ALLOWLIST: '*' }))).toThrow(/disables the allowlist/);
    expect(() => loadAppConfig(productionEnv({ ADMIN_IP_ALLOWLIST: '0.0.0.0/0' }))).toThrow(/disables the allowlist/);
  });

  it('forces the least-privilege database role and a strong password', () => {
    expect(() =>
      loadAppConfig(
        productionEnv({ DATABASE_URL: 'postgresql://gifty_migrator:s3cure-Runtime-Password-42@postgres:5432/g' }),
      ),
    ).toThrow(/least-privilege runtime role/);
    expect(() =>
      loadAppConfig(productionEnv({ DATABASE_URL: 'postgresql://gifty_app:local_dev_only@postgres:5432/g' })),
    ).toThrow(/strong random value/);
  });

  it('never allows stub auth or exposed OTP codes in production', () => {
    expect(() => loadAppConfig(productionEnv({ OTP_EXPOSE_DEV_CODE: 'true' }))).toThrow(/OTP_EXPOSE_DEV_CODE/);
    expect(() => loadAppConfig(productionEnv({ AUTH_STUB_MODE: 'true' }))).toThrow(/AUTH_STUB_MODE/);
    expect(() => loadAppConfig(productionEnv({ APP_ENV: 'testing', AUTH_STUB_MODE: 'true' }))).toThrow(/AUTH_STUB_MODE/);
  });

  it('lets the pre-marketing testing server expose OTP codes while no SMS provider exists', () => {
    const config = loadAppConfig(productionEnv({ APP_ENV: 'testing', OTP_EXPOSE_DEV_CODE: 'true' }));
    expect(config.sms.provider).toBe('stub');
    expect(config.exposeDevOtp).toBe(true);
  });

  it('auto-exposes OTP codes for local/testing stub SMS even when OTP_EXPOSE_DEV_CODE is false', () => {
    const localStub = loadAppConfig({
      APP_ENV: 'local',
      SMS_PROVIDER: 'stub',
      OTP_EXPOSE_DEV_CODE: 'false',
      DATABASE_URL: 'postgresql://gifty_app:local_dev_only@localhost:5432/gifty_local',
      REDIS_URL: 'redis://localhost:6379',
    });
    expect(localStub.exposeDevOtp).toBe(true);

    const testingStub = loadAppConfig(
      productionEnv({ APP_ENV: 'testing', SMS_PROVIDER: 'stub', OTP_EXPOSE_DEV_CODE: 'false' }),
    );
    expect(testingStub.exposeDevOtp).toBe(true);

    const productionStub = loadAppConfig(productionEnv({ SMS_PROVIDER: 'stub', OTP_EXPOSE_DEV_CODE: 'false' }));
    expect(productionStub.exposeDevOtp).toBe(false);
  });

  it('does not auto-expose OTP codes for live HTTP SMS unless OTP_EXPOSE_DEV_CODE is true', () => {
    const sms = {
      SMS_PROVIDER: 'http',
      SMS_HTTP_URL: 'https://sms.example.sy/api/send',
      SMS_HTTP_API_KEY: 'gateway-key',
      OTP_EXPOSE_DEV_CODE: 'false',
    };
    const localLive = loadAppConfig({
      APP_ENV: 'local',
      DATABASE_URL: 'postgresql://gifty_app:local_dev_only@localhost:5432/gifty_local',
      REDIS_URL: 'redis://localhost:6379',
      ...sms,
    });
    expect(localLive.exposeDevOtp).toBe(false);

    const testingLive = loadAppConfig(productionEnv({ APP_ENV: 'testing', ...sms, OTP_EXPOSE_DEV_CODE: 'true' }));
    expect(testingLive.exposeDevOtp).toBe(true);
  });

  it('accepts a production https SMS gateway and refuses unsafe SMS settings', () => {
    const sms = {
      SMS_PROVIDER: 'http',
      SMS_HTTP_URL: 'https://sms.example.sy/api/send',
      SMS_HTTP_API_KEY: 'gateway-key',
    };
    const config = loadAppConfig(productionEnv(sms));
    expect(config.sms.provider).toBe('http');
    expect(config.sms.http?.url).toBe('https://sms.example.sy/api/send');

    expect(() => loadAppConfig(productionEnv({ ...sms, SMS_HTTP_URL: 'http://sms.example.sy/send' }))).toThrow(/https/);
    expect(() => loadAppConfig(productionEnv({ ...sms, SMS_HTTP_API_KEY: '' }))).toThrow(/SMS_HTTP_API_KEY/);
    expect(() => loadAppConfig(productionEnv({ ...sms, SMS_HTTP_URL: '' }))).toThrow(/SMS_HTTP_URL/);
    expect(() => loadAppConfig(productionEnv({ SMS_PROVIDER: 'carrier-pigeon' }))).toThrow();
  });

  it('defaults to the stub provider when no SMS settings are present', () => {
    expect(loadAppConfig(productionEnv()).sms.provider).toBe('stub');
  });
});

function baseInput() {
  const config = loadAppConfig(productionEnv());
  return {
    env: config.env,
    corsOrigins: config.corsOrigins,
    adminIpAllowlist: config.adminIpAllowlist,
    secrets: {},
    knownDevSecrets: [],
  };
}
