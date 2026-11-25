import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { processNotificationJob } from '../processors/notifications.processor';
import { processOutboxRelayJob } from '../processors/outbox-relay.processor';
import { processReconciliationJob } from '../processors/reconciliation.processor';
import { DEFAULT_JOB_OPTIONS, QUEUE_NAMES } from '../queues';

describe('@gifty/worker Phase 1 BullMQ stubs', () => {
  const silentLogger = pino({ level: 'silent' });

  it('defines canonical queue names and exponential backoff defaults', () => {
    expect(QUEUE_NAMES.OUTBOX_RELAY).toBe('gifty-outbox-relay');
    expect(QUEUE_NAMES.NOTIFICATIONS).toBe('gifty-notifications');
    expect(QUEUE_NAMES.RECONCILIATION).toBe('gifty-reconciliation');
    expect(DEFAULT_JOB_OPTIONS.attempts).toBeGreaterThanOrEqual(3);
  });

  it('processes outbox, notification, and reconciliation job stubs cleanly', async () => {
    const outboxRes = await processOutboxRelayJob(
      {
        id: '1',
        data: { eventId: 'evt-1', eventType: 'ORDER_PAID_BY_PARTNER', correlationId: 'corr-1' },
      },
      silentLogger,
    );
    expect(outboxRes.status).toBe('stub_relayed');

    const notifyRes = await processNotificationJob(
      {
        id: '2',
        data: {
          channel: 'sms',
          template: 'card_issued',
          locale: 'ar',
          recipientRef: 'cust-1',
          correlationId: 'corr-1',
        },
      },
      silentLogger,
    );
    expect(notifyRes.status).toBe('stub_sent');

    const reconRes = await processReconciliationJob(
      { id: '3', data: { runDateIso: '2026-11-26', correlationId: 'corr-1' } },
      silentLogger,
    );
    expect(reconRes.discrepancyMinor).toBe('0');
  });
});
