import type { Queue } from 'bullmq';
import type Redis from 'ioredis';
import type { Logger } from 'pino';
import { customerEventsChannel, type OrderLiveEventDto } from '@gifty/contracts';
import type { OutboxEventRow } from '@gifty/db';
import type { NotificationJobPayload } from '../processors/notifications.processor';

export interface OutboxHandlerDeps {
  readonly redis: Pick<Redis, 'publish'>;
  readonly notifications: Pick<Queue<NotificationJobPayload>, 'add'>;
  readonly logger: Logger;
}

interface OrderEventPayload {
  readonly orderId: string;
  readonly customerId: string;
  readonly cardId?: string | null;
}

const LIVE_ORDER_EVENTS: Record<string, { status: OrderLiveEventDto['status']; notify: string | null }> = {
  ORDER_PAID_BY_PARTNER: { status: 'paid', notify: 'card_issued' },
  ORDER_PAID_ONLINE: { status: 'paid', notify: 'card_issued' },
  ORDER_PAID_MERCHANT_EXCEPTION: { status: 'paid', notify: 'card_issued' },
  ORDER_EXPIRED: { status: 'expired', notify: 'order_expired' },
};

/**
 * Turns an outbox row into (1) an instant Redis event for the customer's open SSE streams and
 * (2) a deduplicated notification job. Throwing makes the relay retry with backoff, so both
 * effects are idempotent: Pub/Sub is fire-and-forget and the job id is derived from the event id.
 */
export function createOutboxHandler(deps: OutboxHandlerDeps) {
  return async (event: OutboxEventRow): Promise<void> => {
    const mapping = LIVE_ORDER_EVENTS[event.eventType];
    if (!mapping) {
      deps.logger.debug({ eventId: event.id, eventType: event.eventType }, 'Outbox event has no live consumer');
      return;
    }
    const payload = event.payloadJson as unknown as OrderEventPayload;
    const live: OrderLiveEventDto = {
      type: event.eventType as OrderLiveEventDto['type'],
      orderId: payload.orderId,
      status: mapping.status,
      cardId: payload.cardId ?? null,
    };
    await deps.redis.publish(customerEventsChannel(payload.customerId), JSON.stringify(live));

    if (mapping.notify) {
      await deps.notifications.add(
        'notify',
        {
          channel: 'sms',
          template: mapping.notify,
          locale: 'ar',
          recipientRef: payload.customerId,
          correlationId: event.correlationId,
        },
        { jobId: `notify-${event.id}`, attempts: 5, backoff: { type: 'exponential', delay: 2_000 } },
      );
    }
    deps.logger.info(
      { eventId: event.id, eventType: event.eventType, correlationId: event.correlationId },
      'Outbox event relayed',
    );
  };
}
