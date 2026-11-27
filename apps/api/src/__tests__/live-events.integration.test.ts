import Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { customerEventsChannel, type OrderLiveEventDto } from '@gifty/contracts';
import { idemKey, startHarness, type Harness } from './harness';

async function readSseEvents(
  url: string,
  token: string,
  until: (events: OrderLiveEventDto[]) => boolean,
  timeoutMs = 5000,
): Promise<OrderLiveEventDto[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const events: OrderLiveEventDto[] = [];
  try {
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' }, signal: controller.signal });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (!until(events)) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        const data = frame.split('\n').find((l) => l.startsWith('data:'));
        if (data) events.push(JSON.parse(data.slice(5).trim()) as OrderLiveEventDto);
      }
    }
  } catch (error) {
    if (!(error instanceof Error && error.name === 'AbortError')) throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return events;
}

describe.skipIf(!process.env.DATABASE_URL)('SSE live order events', () => {
  let h: Harness;
  let baseUrl: string;
  let redis: Redis;

  beforeAll(async () => {
    h = await startHarness();
    await h.app.listen(0, '127.0.0.1');
    baseUrl = await h.app.getUrl();
    redis = new Redis(h.config.env.REDIS_URL);
  });

  afterAll(async () => {
    redis?.disconnect();
    await h?.stop();
  });

  it('sends a snapshot and then pushes the relayed event only to the owner', async () => {
    const owner = await h.customerLogin();
    const stranger = await h.customerLogin();
    const [productId] = h.seed.productIds;
    const order = await h.api('POST', '/orders', { token: owner.token, body: { productId, amountMinor: '5000000' }, headers: { 'idempotency-key': idemKey('o') } });
    const orderId = order.body.id as string;

    const forbidden = await fetch(`${baseUrl}/orders/${orderId}/events`, { headers: { authorization: `Bearer ${stranger.token}` } });
    expect(forbidden.status).toBe(404);
    await forbidden.body?.cancel();

    const pending = readSseEvents(`${baseUrl}/orders/${orderId}/events`, owner.token, (e) => e.length >= 2);
    await new Promise((r) => setTimeout(r, 400));
    const cardId = '11111111-1111-4111-8111-111111111111';
    await redis.publish(customerEventsChannel(owner.userId), JSON.stringify({ type: 'ORDER_PAID_BY_PARTNER', orderId, status: 'paid', cardId }));
    await redis.publish(customerEventsChannel(stranger.userId), JSON.stringify({ type: 'ORDER_PAID_BY_PARTNER', orderId, status: 'paid', cardId }));

    const events = await pending;
    expect(events[0]).toMatchObject({ type: 'snapshot', orderId, status: 'pending_payment' });
    expect(events[1]).toMatchObject({ type: 'ORDER_PAID_BY_PARTNER', orderId, status: 'paid' });
    expect(events).toHaveLength(2);
  });
});
