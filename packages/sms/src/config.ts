import { z } from 'zod';
import type { SmsPhoneFormat } from './phone';
import type { SmsLocale } from './types';

export const SMS_PROVIDERS = ['stub', 'http'] as const;
export type SmsProviderName = (typeof SMS_PROVIDERS)[number];

const emptyToUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const booleanFlag = z.preprocess(emptyToUndefined, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true');
const nonNegativeInt = (fallback: number) =>
  z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).default(fallback));

export const smsEnvSchema = z.object({
  SMS_PROVIDER: z.preprocess(emptyToUndefined, z.enum(SMS_PROVIDERS).default('stub')),
  SMS_SENDER_ID: optionalString,
  SMS_DEFAULT_LOCALE: z.preprocess(emptyToUndefined, z.enum(['ar', 'en']).default('ar')),
  SMS_OTP_TEMPLATE_AR: optionalString,
  SMS_OTP_TEMPLATE_EN: optionalString,

  SMS_HTTP_URL: optionalString,
  SMS_HTTP_METHOD: z.preprocess(emptyToUndefined, z.enum(['POST', 'GET']).default('POST')),
  SMS_HTTP_BODY_FORMAT: z.preprocess(emptyToUndefined, z.enum(['json', 'form']).default('json')),
  SMS_HTTP_AUTH: z.preprocess(emptyToUndefined, z.enum(['bearer', 'basic', 'header', 'query', 'body', 'none']).default('bearer')),
  SMS_HTTP_API_KEY: optionalString,
  SMS_HTTP_AUTH_NAME: optionalString,
  SMS_HTTP_FIELD_TO: z.preprocess(emptyToUndefined, z.string().default('to')),
  SMS_HTTP_FIELD_MESSAGE: z.preprocess(emptyToUndefined, z.string().default('message')),
  SMS_HTTP_FIELD_SENDER: z.preprocess(emptyToUndefined, z.string().default('from')),
  SMS_HTTP_FIELD_REFERENCE: optionalString,
  SMS_HTTP_TO_FORMAT: z.preprocess(emptyToUndefined, z.enum(['e164', 'digits', 'local']).default('digits')),
  SMS_HTTP_EXTRA_FIELDS: optionalString,
  SMS_HTTP_SUCCESS_REGEX: optionalString,
  SMS_HTTP_RESPONSE_ID_FIELD: optionalString,
  SMS_HTTP_TIMEOUT_MS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(500).max(60_000).default(8_000)),
  SMS_HTTP_ALLOW_INSECURE: booleanFlag,

  SMS_OTP_RESEND_COOLDOWN_SECONDS: nonNegativeInt(60),
  SMS_OTP_DAILY_LIMIT_PER_DESTINATION: nonNegativeInt(10),
  SMS_OTP_GLOBAL_HOURLY_LIMIT: nonNegativeInt(300),
});

export type SmsEnv = z.infer<typeof smsEnvSchema>;

export interface HttpSmsConfig {
  readonly url: string;
  readonly method: 'POST' | 'GET';
  readonly bodyFormat: 'json' | 'form';
  readonly auth: 'bearer' | 'basic' | 'header' | 'query' | 'body' | 'none';
  readonly apiKey: string | undefined;
  /** Header name (auth=header), or query/body parameter name (auth=query|body). */
  readonly authName: string;
  readonly fieldTo: string;
  readonly fieldMessage: string;
  readonly fieldSender: string;
  readonly fieldReference: string | undefined;
  readonly toFormat: SmsPhoneFormat;
  readonly extraFields: Readonly<Record<string, string>>;
  readonly successRegex: RegExp | undefined;
  readonly responseIdField: string | undefined;
  readonly timeoutMs: number;
}

export interface SmsConfig {
  readonly provider: SmsProviderName;
  readonly senderId: string | undefined;
  readonly defaultLocale: SmsLocale;
  readonly otpTemplates: Partial<Record<SmsLocale, string>>;
  readonly http: HttpSmsConfig | undefined;
  /** 0 disables the corresponding limit. */
  readonly limits: {
    readonly resendCooldownSeconds: number;
    readonly dailyPerDestination: number;
    readonly globalHourly: number;
  };
}

/** `a=1,b=2` -> `{ a: '1', b: '2' }` (comma separated so the env file needs no quoting). */
export function parseExtraFields(raw: string | undefined): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const part of (raw ?? '').split(',')) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const index = trimmed.indexOf('=');
    if (index <= 0) {
      throw new Error(`SMS_HTTP_EXTRA_FIELDS entry "${trimmed}" must look like name=value`);
    }
    fields[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
  }
  return fields;
}

export interface LoadSmsConfigOptions {
  /** Plain-http gateways are only accepted for these environments unless SMS_HTTP_ALLOW_INSECURE=true. */
  readonly appEnv?: string;
}

export function loadSmsConfig(source: Record<string, string | undefined>, options: LoadSmsConfigOptions = {}): SmsConfig {
  const env = smsEnvSchema.parse(source);
  const limits = {
    resendCooldownSeconds: env.SMS_OTP_RESEND_COOLDOWN_SECONDS,
    dailyPerDestination: env.SMS_OTP_DAILY_LIMIT_PER_DESTINATION,
    globalHourly: env.SMS_OTP_GLOBAL_HOURLY_LIMIT,
  };
  const otpTemplates: Partial<Record<SmsLocale, string>> = {
    ...(env.SMS_OTP_TEMPLATE_AR ? { ar: env.SMS_OTP_TEMPLATE_AR } : {}),
    ...(env.SMS_OTP_TEMPLATE_EN ? { en: env.SMS_OTP_TEMPLATE_EN } : {}),
  };
  for (const [locale, template] of Object.entries(otpTemplates)) {
    if (!template.includes('{code}')) {
      throw new Error(`SMS_OTP_TEMPLATE_${locale.toUpperCase()} must contain the {code} placeholder`);
    }
  }
  const base = {
    provider: env.SMS_PROVIDER,
    senderId: env.SMS_SENDER_ID,
    defaultLocale: env.SMS_DEFAULT_LOCALE,
    otpTemplates,
    limits,
  } as const;

  if (env.SMS_PROVIDER === 'stub') {
    return { ...base, http: undefined };
  }

  if (!env.SMS_HTTP_URL) {
    throw new Error('SMS_HTTP_URL is required when SMS_PROVIDER=http');
  }
  let url: URL;
  try {
    url = new URL(env.SMS_HTTP_URL);
  } catch {
    throw new Error('SMS_HTTP_URL is not a valid URL');
  }
  const localLike = options.appEnv === 'local' || options.appEnv === 'testing';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && (localLike || env.SMS_HTTP_ALLOW_INSECURE))) {
    throw new Error(
      'SMS_HTTP_URL must use https (plain http is accepted only for APP_ENV=local/testing or SMS_HTTP_ALLOW_INSECURE=true)',
    );
  }
  if (env.SMS_HTTP_AUTH !== 'none' && !env.SMS_HTTP_API_KEY) {
    throw new Error(`SMS_HTTP_API_KEY is required when SMS_HTTP_AUTH=${env.SMS_HTTP_AUTH} (use none for gateways without a key)`);
  }
  if (env.SMS_HTTP_AUTH === 'basic' && !env.SMS_HTTP_API_KEY?.includes(':')) {
    throw new Error('SMS_HTTP_API_KEY must be "username:password" when SMS_HTTP_AUTH=basic');
  }
  const defaultAuthName = env.SMS_HTTP_AUTH === 'header' ? 'X-API-Key' : 'api_key';
  let successRegex: RegExp | undefined;
  if (env.SMS_HTTP_SUCCESS_REGEX) {
    try {
      successRegex = new RegExp(env.SMS_HTTP_SUCCESS_REGEX);
    } catch {
      throw new Error('SMS_HTTP_SUCCESS_REGEX is not a valid regular expression');
    }
  }

  return {
    ...base,
    http: {
      url: url.toString(),
      method: env.SMS_HTTP_METHOD,
      bodyFormat: env.SMS_HTTP_BODY_FORMAT,
      auth: env.SMS_HTTP_AUTH,
      apiKey: env.SMS_HTTP_API_KEY,
      authName: env.SMS_HTTP_AUTH_NAME ?? defaultAuthName,
      fieldTo: env.SMS_HTTP_FIELD_TO,
      fieldMessage: env.SMS_HTTP_FIELD_MESSAGE,
      fieldSender: env.SMS_HTTP_FIELD_SENDER,
      fieldReference: env.SMS_HTTP_FIELD_REFERENCE,
      toFormat: env.SMS_HTTP_TO_FORMAT,
      extraFields: parseExtraFields(env.SMS_HTTP_EXTRA_FIELDS),
      successRegex,
      responseIdField: env.SMS_HTTP_RESPONSE_ID_FIELD,
      timeoutMs: env.SMS_HTTP_TIMEOUT_MS,
    },
  };
}
