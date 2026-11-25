import crypto from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  InitiatePaymentInput,
  InitiatePaymentResult,
  PaymentProvider,
} from './payment-provider.interface';

/**
 * Experimental/stubbed online payment adapter for the Syria pilot (locked 2026-11-26).
 * Partner cash (Redeem) is the real money path in MVP; live PSP/wallet adapters
 * plug behind PaymentProvider only once merchant/PSP accounts are provisioned.
 */
@Injectable()
export class StubPaymentProvider implements PaymentProvider {
  readonly name = 'gifty-pilot-stub';
  readonly mode = 'stub' as const;

  async initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentResult> {
    const suffix = crypto
      .createHash('sha256')
      .update(`${input.orderId}:${input.idempotencyKey}`)
      .digest('hex')
      .slice(0, 12);

    return {
      provider: this.name,
      rail: input.rail,
      mode: this.mode,
      providerIntentId: `stub_${input.rail}_${suffix}`,
      status: 'initiated',
    };
  }
}
