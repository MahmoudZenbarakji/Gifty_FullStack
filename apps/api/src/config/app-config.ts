import { apiEnvSchema, parseCsvList, type ApiEnv } from '@gifty/config';
import type { CardCodeKeyring } from '@gifty/domain';
import { loadSmsConfig, type SmsConfig } from '@gifty/sms';
import { assertDeploymentConfig } from './deployment-guard';

export interface AppSecrets {
  readonly cardCodePepper: string;
  readonly cardCodeKeyring: CardCodeKeyring;
  readonly totpEncryptionKey: string;
  readonly sessionSecret: string;
  readonly otpSecret: string;
  readonly webhookSecret: string;
}

export interface AppConfig {
  readonly env: ApiEnv;
  readonly corsOrigins: readonly string[];
  readonly adminIpAllowlist: readonly string[];
  readonly secrets: AppSecrets;
  /**
   * Local/testing only: OTP codes are returned in the API response.
   * True when OTP_EXPOSE_DEV_CODE is set, or automatically when SMS_PROVIDER=stub
   * (so local demos work even if the flag was left false/unset). Never true in production.
   */
  readonly exposeDevOtp: boolean;
  readonly sms: SmsConfig;
}

export const APP_CONFIG_TOKEN = Symbol('APP_CONFIG');

/**
 * Publicly known development-only values. They are accepted ONLY when APP_ENV is `local`; every
 * internet-facing environment (staging, testing, production) must provide real secrets or the API
 * refuses to start.
 */
const LOCAL_DEV_SECRETS = {
  CARD_CODE_HMAC_PEPPER: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  CARD_CODE_ENCRYPTION_KEY: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
  TOTP_ENCRYPTION_KEY: '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff',
  SESSION_HMAC_SECRET: 'local-dev-only-session-hmac-secret-do-not-use-elsewhere',
  OTP_HMAC_SECRET: 'local-dev-only-otp-hmac-secret-do-not-use-elsewhere',
  PAYMENT_WEBHOOK_SECRET: 'local-dev-only-payment-webhook-secret-do-not-use-elsewhere',
} as const;

type SecretName = keyof typeof LOCAL_DEV_SECRETS;

function resolveSecret(env: ApiEnv, name: SecretName): string {
  const provided = env[name];
  if (provided && provided.length > 0) {
    return provided;
  }
  if (env.APP_ENV === 'local') {
    return LOCAL_DEV_SECRETS[name];
  }
  throw new Error(`${name} must be set when APP_ENV=${env.APP_ENV}`);
}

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
    CARD_CODE_HMAC_PEPPER: source.CARD_CODE_HMAC_PEPPER,
    CARD_CODE_ENCRYPTION_KEY: source.CARD_CODE_ENCRYPTION_KEY,
    CARD_CODE_ENCRYPTION_KEY_VERSION: source.CARD_CODE_ENCRYPTION_KEY_VERSION,
    TOTP_ENCRYPTION_KEY: source.TOTP_ENCRYPTION_KEY,
    SESSION_HMAC_SECRET: source.SESSION_HMAC_SECRET,
    OTP_HMAC_SECRET: source.OTP_HMAC_SECRET,
    PAYMENT_WEBHOOK_SECRET: source.PAYMENT_WEBHOOK_SECRET,
    OTP_TTL_SECONDS: source.OTP_TTL_SECONDS,
    OTP_EXPOSE_DEV_CODE: source.OTP_EXPOSE_DEV_CODE,
    CUSTOMER_SESSION_TTL_HOURS: source.CUSTOMER_SESSION_TTL_HOURS,
    PARTNER_SESSION_TTL_HOURS: source.PARTNER_SESSION_TTL_HOURS,
    MERCHANT_SESSION_TTL_HOURS: source.MERCHANT_SESSION_TTL_HOURS,
    ADMIN_SESSION_TTL_HOURS: source.ADMIN_SESSION_TTL_HOURS,
    ADMIN_SESSION_IDLE_MINUTES: source.ADMIN_SESSION_IDLE_MINUTES,
    PAYMENT_CODE_TTL_MINUTES: source.PAYMENT_CODE_TTL_MINUTES,
    MAX_PENDING_ORDERS_PER_CUSTOMER: source.MAX_PENDING_ORDERS_PER_CUSTOMER,
  });

  const localLike = env.APP_ENV === 'local' || env.APP_ENV === 'testing';
  if (env.AUTH_STUB_MODE && env.APP_ENV !== 'local') {
    throw new Error('AUTH_STUB_MODE may only be enabled when APP_ENV is local');
  }
  if (env.OTP_EXPOSE_DEV_CODE && !localLike) {
    throw new Error('OTP_EXPOSE_DEV_CODE may only be enabled when APP_ENV is local or testing');
  }

  const secrets: AppSecrets = {
    cardCodePepper: resolveSecret(env, 'CARD_CODE_HMAC_PEPPER'),
    cardCodeKeyring: {
      currentVersion: env.CARD_CODE_ENCRYPTION_KEY_VERSION,
      keys: { [env.CARD_CODE_ENCRYPTION_KEY_VERSION]: resolveSecret(env, 'CARD_CODE_ENCRYPTION_KEY') },
    },
    totpEncryptionKey: resolveSecret(env, 'TOTP_ENCRYPTION_KEY'),
    sessionSecret: resolveSecret(env, 'SESSION_HMAC_SECRET'),
    otpSecret: resolveSecret(env, 'OTP_HMAC_SECRET'),
    webhookSecret: resolveSecret(env, 'PAYMENT_WEBHOOK_SECRET'),
  };

  const corsOrigins = parseCsvList(env.CORS_ORIGINS);
  const adminIpAllowlist = parseCsvList(env.ADMIN_IP_ALLOWLIST);
  assertDeploymentConfig({
    env,
    corsOrigins,
    adminIpAllowlist,
    secrets: {
      CARD_CODE_HMAC_PEPPER: secrets.cardCodePepper,
      CARD_CODE_ENCRYPTION_KEY: secrets.cardCodeKeyring.keys[env.CARD_CODE_ENCRYPTION_KEY_VERSION] ?? '',
      TOTP_ENCRYPTION_KEY: secrets.totpEncryptionKey,
      SESSION_HMAC_SECRET: secrets.sessionSecret,
      OTP_HMAC_SECRET: secrets.otpSecret,
      PAYMENT_WEBHOOK_SECRET: secrets.webhookSecret,
    },
    knownDevSecrets: Object.values(LOCAL_DEV_SECRETS),
  });

  const sms = loadSmsConfig(source, { appEnv: env.APP_ENV });
  // Local/testing + stub SMS: always return the code so testers can sign in without real SMS.
  // OTP_EXPOSE_DEV_CODE also covers live HTTP gateways in local/testing. Never in production.
  const exposeDevOtp = localLike && (env.OTP_EXPOSE_DEV_CODE || sms.provider === 'stub');

  return {
    env,
    corsOrigins,
    adminIpAllowlist,
    secrets,
    exposeDevOtp,
    sms,
  };
}
