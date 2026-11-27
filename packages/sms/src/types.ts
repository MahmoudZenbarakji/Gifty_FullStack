export type SmsLocale = 'ar' | 'en';

export type SmsMode = 'stub' | 'live';

export interface SmsSendResult {
  readonly provider: string;
  readonly mode: SmsMode;
  /** Gateway message id when the gateway returns one and SMS_HTTP_RESPONSE_ID_FIELD is configured. */
  readonly messageId?: string;
}

export interface OtpSms {
  /** Destination in E.164 (`+9639XXXXXXXX`). */
  readonly to: string;
  readonly code: string;
  readonly ttlSeconds: number;
  readonly locale?: SmsLocale;
  /** Opaque correlation id; never contains the code. */
  readonly reference?: string;
}

export interface TransactionalSms {
  readonly to: string;
  readonly text: string;
  readonly reference?: string;
}

export interface SmsProvider {
  readonly name: string;
  readonly mode: SmsMode;
  sendOtp(message: OtpSms): Promise<SmsSendResult>;
  sendTransactional(message: TransactionalSms): Promise<SmsSendResult>;
}

/** Minimal logger shape satisfied by pino and by Nest's Logger adapters. */
export interface SmsLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export const silentSmsLogger: SmsLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export class SmsDeliveryError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'SmsDeliveryError';
  }
}
