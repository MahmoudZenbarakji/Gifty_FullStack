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

export interface PaymentProvider {
  readonly name: string;
  readonly mode: 'stub' | 'live';
  initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentResult>;
}
