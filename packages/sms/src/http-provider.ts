import type { HttpSmsConfig } from './config';
import { formatSyrianMsisdn, maskMsisdn } from './phone';
import { renderOtpMessage } from './templates';
import {
  silentSmsLogger,
  SmsDeliveryError,
  type OtpSms,
  type SmsLocale,
  type SmsLogger,
  type SmsProvider,
  type SmsSendResult,
  type TransactionalSms,
} from './types';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface HttpSmsProviderOptions {
  readonly config: HttpSmsConfig;
  readonly senderId?: string;
  readonly otpTemplates?: Partial<Record<SmsLocale, string>>;
  readonly defaultLocale?: SmsLocale;
  readonly logger?: SmsLogger;
  readonly fetch?: FetchLike;
}

/**
 * Vendor-neutral SMS gateway adapter. Most regional gateways accept "POST (or GET) a few named
 * fields with an API key"; every name, the auth style and the success check are env-configured, so
 * switching vendors is a config change, not a code change. The request body is never logged.
 */
export class HttpSmsProvider implements SmsProvider {
  readonly name = 'http';
  readonly mode = 'live' as const;
  private readonly config: HttpSmsConfig;
  private readonly logger: SmsLogger;
  private readonly fetchImpl: FetchLike;
  private readonly otpTemplates: Partial<Record<SmsLocale, string>>;
  private readonly defaultLocale: SmsLocale;
  private readonly senderId: string | undefined;

  constructor(options: HttpSmsProviderOptions) {
    this.config = options.config;
    this.logger = options.logger ?? silentSmsLogger;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.otpTemplates = options.otpTemplates ?? {};
    this.defaultLocale = options.defaultLocale ?? 'ar';
    this.senderId = options.senderId;
  }

  sendOtp(message: OtpSms): Promise<SmsSendResult> {
    const text = renderOtpMessage(
      this.otpTemplates,
      message.locale ?? this.defaultLocale,
      message.code,
      message.ttlSeconds,
    );
    return this.send('otp', message.to, text, message.reference);
  }

  sendTransactional(message: TransactionalSms): Promise<SmsSendResult> {
    return this.send('transactional', message.to, message.text, message.reference);
  }

  private async send(kind: 'otp' | 'transactional', to: string, text: string, reference?: string): Promise<SmsSendResult> {
    const cfg = this.config;
    const fields: Record<string, string> = { ...cfg.extraFields };
    fields[cfg.fieldTo] = formatSyrianMsisdn(to, cfg.toFormat);
    fields[cfg.fieldMessage] = text;
    if (this.senderId && cfg.fieldSender) {
      fields[cfg.fieldSender] = this.senderId;
    }
    if (reference && cfg.fieldReference) {
      fields[cfg.fieldReference] = reference;
    }

    const headers: Record<string, string> = { Accept: 'application/json, text/plain;q=0.9, */*;q=0.1' };
    let url = cfg.url;
    switch (cfg.auth) {
      case 'bearer':
        headers.Authorization = `Bearer ${cfg.apiKey}`;
        break;
      case 'basic':
        headers.Authorization = `Basic ${Buffer.from(cfg.apiKey ?? '').toString('base64')}`;
        break;
      case 'header':
        headers[cfg.authName] = cfg.apiKey ?? '';
        break;
      case 'body':
        fields[cfg.authName] = cfg.apiKey ?? '';
        break;
      case 'query': {
        const withKey = new URL(url);
        withKey.searchParams.set(cfg.authName, cfg.apiKey ?? '');
        url = withKey.toString();
        break;
      }
      case 'none':
        break;
    }

    let body: string | undefined;
    if (cfg.method === 'GET') {
      const withFields = new URL(url);
      for (const [name, value] of Object.entries(fields)) {
        withFields.searchParams.set(name, value);
      }
      url = withFields.toString();
    } else if (cfg.bodyFormat === 'json') {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      body = JSON.stringify(fields);
    } else {
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=utf-8';
      body = new URLSearchParams(fields).toString();
    }

    const logContext = { provider: this.name, kind, to: maskMsisdn(to), reference };
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: cfg.method,
        headers,
        ...(body !== undefined ? { body } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      this.logger.error({ ...logContext, reason: timedOut ? 'timeout' : 'network' }, 'SMS gateway unreachable');
      throw new SmsDeliveryError(timedOut ? 'SMS gateway timed out' : 'SMS gateway unreachable', true);
    }

    const responseText = await response.text().catch(() => '');
    const accepted = response.ok && (!cfg.successRegex || cfg.successRegex.test(responseText));
    if (!accepted) {
      const retryable = response.status === 429 || response.status >= 500;
      this.logger.error(
        { ...logContext, status: response.status, response: sanitizeGatewayText(responseText) },
        'SMS gateway rejected the message',
      );
      throw new SmsDeliveryError(`SMS gateway rejected the message (HTTP ${response.status})`, retryable, response.status);
    }

    const messageId = extractField(responseText, cfg.responseIdField);
    this.logger.info({ ...logContext, status: response.status, messageId }, 'SMS accepted by gateway');
    return { provider: this.name, mode: this.mode, ...(messageId ? { messageId } : {}) };
  }
}

/** Gateways sometimes echo the message; keep logs free of digit runs (codes, phone numbers) and bound the size. */
export function sanitizeGatewayText(text: string): string {
  return text.replace(/\d{4,}/g, '***').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function extractField(text: string, path: string | undefined): string | undefined {
  if (!path) {
    return undefined;
  }
  try {
    let current: unknown = JSON.parse(text);
    for (const segment of path.split('.')) {
      if (current === null || typeof current !== 'object') {
        return undefined;
      }
      current = (current as Record<string, unknown>)[segment];
    }
    return typeof current === 'string' || typeof current === 'number' ? String(current) : undefined;
  } catch {
    return undefined;
  }
}
