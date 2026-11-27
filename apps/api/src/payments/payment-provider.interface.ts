import type { CurrencyCode, MinorUnits } from '@gifty/config';

export const ONLINE_PAYMENT_RAILS = [
  'bank_card',
  'syriatel_cash',
  'mtn_cash',
  'shamcash',
] as const;

export type OnlinePaymentRail = (typeof ONLINE_PAYMENT_RAILS)[number];

export interface InitiatePaymentInput {
  readonly orderId: string;
  readonly rail: OnlinePaymentRail;
  readonly amountMinor: MinorUnits;
  readonly currencyCode: CurrencyCode;
  readonly idempotencyKey: string;
}

export interface InitiatePaymentResult {
  readonly provider: string;
  readonly rail: OnlinePaymentRail;
  readonly mode: 'stub' | 'live';
  readonly providerIntentId: string;
  readonly status: 'initiated';
}

/** Provider-agnostic, already verified payment event (what the ingestion pipeline consumes). */
export interface PaymentWebhookEvent {
  readonly id: string;
  readonly type: 'payment.succeeded' | 'payment.failed';
  readonly providerIntentId: string;
  readonly amountMinor: bigint;
  readonly currencyCode: string;
}

export class InvalidWebhookError extends Error {
  constructor(
    readonly reason: 'malformed' | 'stale' | 'bad_signature' | 'bad_payload',
  ) {
    super(`Invalid payment webhook: ${reason}`);
  }
}

export interface PaymentProvider {
  readonly name: string;
  readonly mode: 'stub' | 'live';
  initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentResult>;
  /** Verifies the signature over the RAW body and returns the parsed event, or throws InvalidWebhookError. */
  verifyWebhook(rawBody: string, signatureHeader: string | undefined): PaymentWebhookEvent;
}

export const PAYMENT_PROVIDER_TOKEN = Symbol('PAYMENT_PROVIDER');
