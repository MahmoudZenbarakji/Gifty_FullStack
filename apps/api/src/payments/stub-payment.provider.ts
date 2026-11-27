import crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { signWebhookPayload, verifyWebhookSignature } from '@gifty/domain';
import { stubWebhookEventSchema } from '@gifty/contracts';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import {
  InvalidWebhookError,
  type InitiatePaymentInput,
  type InitiatePaymentResult,
  type PaymentProvider,
  type PaymentWebhookEvent,
} from './payment-provider.interface';

/**
 * Experimental/stubbed online payment adapter for the Syria pilot (locked 2026-11-26).
 * Partner cash (Redeem) is the real money path in MVP; live PSP/wallet adapters
 * plug behind PaymentProvider only once merchant/PSP accounts are provisioned.
 *
 * The stub "PSP" confirms payments by sending a signed webhook exactly like a live PSP would, so the
 * simulated confirmation exercises the same signature check, dedupe and ingestion code as production.
 */
@Injectable()
export class StubPaymentProvider implements PaymentProvider {
  readonly name = 'gifty-pilot-stub';
  readonly mode = 'stub' as const;

  constructor(@Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig) {}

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

  verifyWebhook(rawBody: string, signatureHeader: string | undefined): PaymentWebhookEvent {
    const verification = verifyWebhookSignature(
      this.config.secrets.webhookSecret,
      rawBody,
      signatureHeader,
    );
    if (!verification.ok) {
      throw new InvalidWebhookError(verification.reason);
    }
    let json: unknown;
    try {
      json = JSON.parse(rawBody);
    } catch {
      throw new InvalidWebhookError('bad_payload');
    }
    const parsed = stubWebhookEventSchema.safeParse(json);
    if (!parsed.success) {
      throw new InvalidWebhookError('bad_payload');
    }
    return {
      id: parsed.data.id,
      type: parsed.data.type,
      providerIntentId: parsed.data.providerIntentId,
      amountMinor: BigInt(parsed.data.amountMinor),
      currencyCode: parsed.data.currencyCode,
    };
  }

  /** Stub-only: what the simulated PSP would POST to our webhook endpoint. */
  signSimulatedEvent(event: {
    id: string;
    type: 'payment.succeeded' | 'payment.failed';
    providerIntentId: string;
    amountMinor: string;
    currencyCode: string;
  }): { rawBody: string; signature: string } {
    const rawBody = JSON.stringify(event);
    return { rawBody, signature: signWebhookPayload(this.config.secrets.webhookSecret, rawBody) };
  }
}
