import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { giftCards } from '@gifty/db';
import { startHarness, type Harness } from './harness';

describe.skipIf(!process.env.DATABASE_URL)('Gift share + unbox API', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness();
  });

  afterAll(async () => {
    await h?.stop();
  });

  it('creates an idempotent share link, serves public unbox, and records opened state', async () => {
    const customer = await h.customerLogin();
    const { cardId } = await h.issueCard({ ownerId: customer.userId });

    const first = await h.api('POST', `/cards/${cardId}/share`, { token: customer.token, body: {} });
    expect(first.status).toBe(200);
    expect(first.body.cardId).toBe(cardId);
    expect(first.body.shareToken).toMatch(/^[A-Za-z0-9_-]{32,64}$/);
    expect(first.body.path).toBe(`/gifts/${first.body.shareToken}`);
    expect(first.body.giftOpenedAt).toBeNull();

    const second = await h.api('POST', `/cards/${cardId}/share`, { token: customer.token, body: {} });
    expect(second.status).toBe(200);
    expect(second.body.shareToken).toBe(first.body.shareToken);

    const token = first.body.shareToken as string;
    const publicGet = await h.api('GET', `/gifts/${token}`);
    expect(publicGet.status).toBe(200);
    expect(publicGet.body.shareToken).toBe(token);
    expect(publicGet.body.balanceMinor).toBeTruthy();
    expect(publicGet.body.merchantNameAr).toBeTruthy();
    expect(publicGet.body.giftOpenedAt).toBeNull();
    expect(publicGet.body.maskedCode).toMatch(/^\*{4}-\*{4}-\*{4}-.{4}$/);
    expect(publicGet.body).not.toHaveProperty('code');
    expect(publicGet.body).not.toHaveProperty('cardId');
    expect(publicGet.body).not.toHaveProperty('codeEncrypted');
    expect(publicGet.body).not.toHaveProperty('codeHash');

    const open = await h.api('POST', `/gifts/${token}/open`, { body: {} });
    expect(open.status).toBe(200);
    expect(open.body.giftOpenedAt).toBeTruthy();

    const openAgain = await h.api('POST', `/gifts/${token}/open`, { body: {} });
    expect(openAgain.status).toBe(200);
    expect(openAgain.body.giftOpenedAt).toBe(open.body.giftOpenedAt);

    const detail = await h.api('GET', `/cards/${cardId}`, { token: customer.token });
    expect(detail.status).toBe(200);
    expect(detail.body.shareToken).toBe(token);
    expect(detail.body.giftOpenedAt).toBe(open.body.giftOpenedAt);

    const [row] = await h.db.db.select().from(giftCards).where(eq(giftCards.id, cardId));
    expect(row?.shareToken).toBe(token);
    expect(row?.giftOpenedAt).toBeTruthy();
  });

  it('rejects invalid tokens and foreign owners', async () => {
    const alice = await h.customerLogin();
    const bob = await h.customerLogin();
    const { cardId } = await h.issueCard({ ownerId: alice.userId });

    expect((await h.api('POST', `/cards/${cardId}/share`, { token: bob.token, body: {} })).status).toBe(404);
    expect((await h.api('GET', '/gifts/not-a-valid-token')).status).toBe(404);
    expect((await h.api('GET', '/gifts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
  });
});
