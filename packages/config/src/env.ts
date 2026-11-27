import { z } from 'zod';

export const APP_ENVS = ['local', 'staging', 'testing', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export const PAYMENT_MODES = ['stub', 'live'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ENV: z.enum(APP_ENVS).default('local'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  MARKET_COUNTRY_CODE: z.string().length(2).default('SY'),
  DEFAULT_CURRENCY_CODE: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default('SYP'),
  ONLINE_PAYMENTS_MODE: z.enum(PAYMENT_MODES).default('stub'),
  PARTNER_CASH_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export const apiEnvSchema = baseEnvSchema.extend({
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003'),
  ADMIN_IP_ALLOWLIST: z.string().default('127.0.0.1,::1'),
  AUTH_STUB_MODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  CARD_CODE_HMAC_PEPPER: z.string().optional(),
  CARD_CODE_ENCRYPTION_KEY: z.string().optional(),
  CARD_CODE_ENCRYPTION_KEY_VERSION: z.coerce.number().int().positive().default(1),
  TOTP_ENCRYPTION_KEY: z.string().optional(),
  SESSION_HMAC_SECRET: z.string().optional(),
  OTP_HMAC_SECRET: z.string().optional(),
  PAYMENT_WEBHOOK_SECRET: z.string().optional(),
  OTP_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  OTP_EXPOSE_DEV_CODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  CUSTOMER_SESSION_TTL_HOURS: z.coerce.number().int().positive().default(168),
  PARTNER_SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),
  MERCHANT_SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),
  ADMIN_SESSION_TTL_HOURS: z.coerce.number().int().positive().max(24).default(8),
  ADMIN_SESSION_IDLE_MINUTES: z.coerce.number().int().positive().max(240).default(30),
  PAYMENT_CODE_TTL_MINUTES: z.coerce.number().int().positive().default(1440),
  MAX_PENDING_ORDERS_PER_CUSTOMER: z.coerce.number().int().positive().default(5),
  ENABLE_SWAGGER: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export const workerEnvSchema = baseEnvSchema.extend({
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(5),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(500),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function parseCsvList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function isIpAllowlisted(ip: string | undefined, allowlist: readonly string[]): boolean {
  if (!ip) {
    return false;
  }
  const normalized = ip.replace(/^::ffff:/, '').trim();
  return allowlist.some((allowed) => {
    const cleanAllowed = allowed.replace(/^::ffff:/, '').trim();
    return cleanAllowed === '*' || cleanAllowed === normalized;
  });
}
