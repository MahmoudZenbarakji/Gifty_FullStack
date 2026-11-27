import { randomUUID } from 'node:crypto';
import IORedis from 'ioredis';
import pino from 'pino';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { customerEventsChannel, type OrderLiveEventDto } from '@gifty/contracts';
import {
  enqueueOutboxEvent,
  giftCardProducts,
  merchants,
  orders,
  outboxEvents,
  partnerPaymentCodes,
  relayOutboxBatch,
  users,
} from '@gifty/db';
import { createTestDatabase, type TestDatabase } from '@gifty/db/testing';
import { sweepExpiredPaymentCodes } from '../jobs/expiry-sweep';
import { createOutboxHandler } from '../outbox/handler';

const logger = pino({ level: 'silent' });

describe.skipIf(!process.env.DATABASE_URL)('outbox relay -> Redis live event + notification job', () => {
  let db: TestDatabase;
  let publisher: IORedis;
  let subscriber: IORedis;

  beforeAll(async () => {
    db = await createTestDatabase();
    const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
    publisher = new IORedis(url);
    subscriber = new IORedis(url);
  });

  afterAll(async () => {
    publisher?.disconnect();
    subscriber?.disconnect();
    await db?.drop();
  });

  it('publishes the customer event immediately and enqueues one deduplicated notification', async () => {
    const customerId = randomUUID();
    const orderId = randomUUID();
    const cardId = randomUUID();
    const received: OrderLiveEventDto[] = [];
    await subscriber.subscribe(customerEventsChannel(customerId));
    subscriber.on('message', (_c, message) => received.push(JSON.parse(message) as OrderLiveEventDto));

    await enqueueOutboxEvent(db.db, {
      aggregateType: 'order',
      aggregateId: orderId,
      eventType: 'ORDER_PAID_BY_PARTNER',
      correlationId: 'corr-1',
      payload: { orderId, customerId, cardId },
    });

    const jobs: Array<{ name: string; data: unknown; opts: { jobId?: string } }> = [];
    const handler = createOutboxHandler({
      redis: publisher,
      notifications: {
        add: (async (name: string, data: unknown, opts: { jobId?: string }) => {
          jobs.push({ name, data, opts });
        }) as never,
      },
      logger,
    });

    const result = await relayOutboxBatch(db.db, handler);
    expect(result.published).toBeGreaterThanOrEqual(1);

    await expect.poll(() => received.length, { timeout: 3000 }).toBe(1);
    expect(received[0]).toEqual({ type: 'ORDER_PAID_BY_PARTNER', orderId, status: 'paid', cardId });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.opts.jobId).toMatch(/^notify-/);
    expect(JSON.stringify(jobs[0]?.data)).not.toMatch(/\+963/);

    const again = await relayOutboxBatch(db.db, handler);
    expect(again.published).toBe(0);
  });

  it('retries failed relays instead of losing the event', async () => {
    const orderId = randomUUID();
    await enqueueOutboxEvent(db.db, {
      aggregateType: 'order',
      aggregateId: orderId,
      eventType: 'ORDER_PAID_ONLINE',
      correlationId: 'corr-2',
      payload: { orderId, customerId: randomUUID(), cardId: randomUUID() },
    });
    const failing = createOutboxHandler({
      redis: { publish: async () => { throw new Error('redis down'); } },
      notifications: { add: (async () => undefined) as never },
      logger,
    });
    const result = await relayOutboxBatch(db.db, failing);
    expect(result.retried).toBe(1);
    const [row] = await db.db.select().from(outboxEvents).where(eq(outboxEvents.aggregateId, orderId));
    expect(row?.status).toBe('pending');
    expect(row?.attempts).toBe(1);
  });

  it('sweeps expired payment codes and their unpaid orders, emitting ORDER_EXPIRED', async () => {
    const [merchant] = await db.db.insert(merchants).values({ slug: 'm', legalName: 'm', displayNameAr: 'm', displayNameEn: 'm' }).returning();
    const [customer] = await db.db.insert(users).values({ realm: 'customer', phone: '+963900000099' }).returning();
    const [product] = await db.db.insert(giftCardProducts).values({
      merchantId: merchant!.id, nameAr: 'p', nameEn: 'p', currencyCode: 'SYP', minAmountMinor: 1n, maxAmountMinor: 10n ** 9n,
    }).returning();
    const [order] = await db.db.insert(orders).values({
      orderNumber: `GFT-${randomUUID().slice(0, 8).toUpperCase()}`,
      customerId: customer!.id, merchantId: merchant!.id, productId: product!.id,
      amountMinor: 100n, currencyCode: 'SYP', status: 'pending_payment', paymentMethod: 'partner_cash',
    }).returning();
    await db.db.insert(partnerPaymentCodes).values({
      orderId: order!.id, code: 'ABCDE-FGHJK', amountMinor: 100n, currencyCode: 'SYP',
      expiresAt: new Date(Date.now() - 1000),
    });

    expect(await sweepExpiredPaymentCodes(db.db)).toBe(1);
    expect(await sweepExpiredPaymentCodes(db.db)).toBe(0);
    const [after] = await db.db.select().from(orders).where(eq(orders.id, order!.id));
    expect(after?.status).toBe('expired');
    const events = await db.db.select().from(outboxEvents).where(eq(outboxEvents.aggregateId, order!.id));
    expect(events.map((e) => e.eventType)).toEqual(['ORDER_EXPIRED']);
  });
});
