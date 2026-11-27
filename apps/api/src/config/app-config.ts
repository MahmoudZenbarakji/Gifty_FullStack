import { apiEnvSchema, parseCsvList, type ApiEnv } from '@gifty/config';

export interface AppConfig {
  readonly env: ApiEnv;
  readonly corsOrigins: readonly string[];
  readonly adminIpAllowlist: readonly string[];
}

export const APP_CONFIG_TOKEN = Symbol('APP_CONFIG');

export function loadAppConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const env = apiEnvSchema.parse({
    NODE_ENV: source.NODE_ENV,
    APP_ENV: source.APP_ENV,
    LOG_LEVEL: source.LOG_LEVEL,
    DATABASE_URL:
      source.DATABASE_URL ??
      'postgresql://gifty_app:local_dev_only@localhost:5432/gifty_local',
    REDIS_URL: source.REDIS_URL ?? 'redis://localhost:6379',
    MARKET_COUNTRY_CODE: source.MARKET_COUNTRY_CODE,
    DEFAULT_CURRENCY_CODE: source.DEFAULT_CURRENCY_CODE,
    ONLINE_PAYMENTS_MODE: source.ONLINE_PAYMENTS_MODE,
    PARTNER_CASH_ENABLED: source.PARTNER_CASH_ENABLED,
    API_PORT: source.API_PORT,
    API_HOST: source.API_HOST,
    CORS_ORIGINS: source.CORS_ORIGINS,
    ADMIN_IP_ALLOWLIST: source.ADMIN_IP_ALLOWLIST,
    AUTH_STUB_MODE: source.AUTH_STUB_MODE,
    ENABLE_SWAGGER: source.ENABLE_SWAGGER,
  });

  return {
    env,
    corsOrigins: parseCsvList(env.CORS_ORIGINS),
    adminIpAllowlist: parseCsvList(env.ADMIN_IP_ALLOWLIST),
  };
}
