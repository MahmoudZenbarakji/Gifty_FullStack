import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { orders, paymentIntents, paymentWebhooks, type DatabaseHandle } from '@gifty/db';
import { AuditService, anonymousActor } from '../common/audit.service';
import { ApiException } from '../common/errors';
import type { RequestMeta } from '../common/request-context';
import { CardIssuanceService } from '../cards/card-issuance.service';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { InvalidWebhookError } from './payment-provider.interface';
import { StubPaymentProvider } from './stub-payment.provider';

export type WebhookOutcome =
  | 'processed'
  | 'duplicate'
  | 'ignored_unknown_intent'
  | 'ignored_amount_mismatch'
  | 'ignored_order_not_payable'
  | 'failure_recorded';

/**
 * Provider-agnostic webhook ingestion. Order of operations is the security contract:
 * verify signature over the raw body -> dedupe on (provider, event id) -> match intent, amount and
 * currency -> confirm payment and issue the card, all in one database transaction.
 */
@Injectable()
export class PaymentWebhookService {
  private readonly logger = new Logger(PaymentWebhookService.name);

  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    private readonly provider: StubPaymentProvider,
    private readonly issuance: CardIssuanceService,
    private readonly audit: AuditService,
  ) {}

  async ingest(
    providerName: string,
    rawBody: string,
    signatureHeader: string | undefined,
    meta: RequestMeta,
  ): Promise<{ outcome: WebhookOutcome }> {
    let event;
    try {
      event = this.provider.verifyWebhook(rawBody, signatureHeader);
    } catch (error) {
      if (error instanceof InvalidWebhookError) {
        this.logger.warn(`Rejected payment webhook: ${error.reason}`);
        await this.audit.record({
          action: 'payment.webhook',
          outcome: 'denied',
          actor: anonymousActor('customer', `psp:${providerName}`),
          meta,
          metadata: { reason: error.reason },
        });
        throw new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_WEBHOOK', 'Invalid webhook signature or payload');
      }
      throw error;
    }

    const outcome = await this.database.db.transaction(async (tx): Promise<WebhookOutcome> => {
      const inserted = await tx
        .insert(paymentWebhooks)
        .values({
          provider: providerName,
          eventId: event.id,
          eventType: event.type,
          providerIntentId: event.providerIntentId,
          outcome: 'received',
          payloadJson: JSON.parse(rawBody) as Record<string, unknown>,
        })
        .onConflictDoNothing()
        .returning({ id: paymentWebhooks.id });
      if (inserted.length === 0) {
        return 'duplicate';
      }
      const webhookId = inserted[0]!.id;
      const finish = async (result: WebhookOutcome): Promise<WebhookOutcome> => {
        await tx.update(paymentWebhooks).set({ outcome: result }).where(eq(paymentWebhooks.id, webhookId));
        return result;
      };

      const [intent] = await tx
        .select()
        .from(paymentIntents)
        .where(eq(paymentIntents.providerIntentId, event.providerIntentId))
        .limit(1)
        .for('update');
      if (!intent || intent.provider !== providerName) {
        return finish('ignored_unknown_intent');
      }
      if (intent.amountMinor !== event.amountMinor || intent.currencyCode !== event.currencyCode) {
        this.logger.error(`Webhook ${event.id} amount/currency mismatch for intent ${intent.id}`);
        return finish('ignored_amount_mismatch');
      }

      if (event.type === 'payment.failed') {
        await tx
          .update(paymentIntents)
          .set({ status: 'failed', updatedAt: new Date() })
          .where(eq(paymentIntents.id, intent.id));
        return finish('failure_recorded');
      }

      await tx
        .update(paymentIntents)
        .set({ status: 'succeeded', updatedAt: new Date() })
        .where(eq(paymentIntents.id, intent.id));

      const [order] = await tx.select().from(orders).where(eq(orders.id, intent.orderId)).limit(1).for('update');
      if (!order) {
        return finish('ignored_unknown_intent');
      }
      // Online rails only; partner_cash and merchant_exception are not PSP webhook paths.
      if (intent.rail === 'partner_cash' || intent.rail === 'merchant_exception') {
        return finish('ignored_unknown_intent');
      }
      const result = await this.issuance.confirmPaymentAndIssueCard(tx, {
        orderId: order.id,
        via: 'online',
        paymentMethod: intent.rail,
        actor: { actorId: `psp:${providerName}`, realm: 'customer', role: 'customer' },
        meta,
      });
      return finish(result.ok ? 'processed' : 'ignored_order_not_payable');
    });

    return { outcome };
  }
}
