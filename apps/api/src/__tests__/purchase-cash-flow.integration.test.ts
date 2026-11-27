import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditLogs,
  checkLedgerInvariants,
  giftCards,
  ledgerTransactions,
  orders,
  outboxEvents,
  partnerPaymentCodes,
} from '@gifty/db';
import { idemKey, startHarness, type Harness } from './harness';

const AMOUNT = '5000000';

describe.skipIf(!process.env.DATABASE_URL)('Phase 2 customer purchase + partner cash flow', () => {
  let h: Harness;
  let cashierToken: string;

  beforeAll(async () => {
    h = await startHarness();
    cashierToken = await h.staffToken();
  });

  afterAll(async () => {
    await h?.stop();
  });

  async function createCashOrder(token: string, amountMinor = AMOUNT) {
    const [productId] = h.seed.productIds;
    const created = await h.api('POST', '/orders', {
      token,
      body: { productId, amountMinor },
      headers: { 'idempotency-key': idemKey('order') },
    });
    expect(created.status).toBe(201);
    const withCode = await h.api('POST', `/orders/${created.body.id}/pay/partner-cash`, {
      token,
      headers: { 'idempotency-key': idemKey('cash') },
    });
    expect(withCode.status).toBe(200);
    return withCode.body;
  }

  const redeem = (id: string, key = idemKey('redeem'), token = cashierToken) =>
    h.api('POST', `/partner/payment-codes/${id}/redeem`, { token, headers: { 'idempotency-key': key } });

  it('runs the full cash path: OTP login, order, code, partner redeem, card, ledger, audit, outbox', async () => {
    const customer = await h.customerLogin();
    const catalog = await h.api('GET', '/catalog/merchants', { token: customer.token });
    expect(catalog.status).toBe(200);

    const order = await createCashOrder(customer.token);
    expect(order.status).toBe('pending_payment');
    expect(order.paymentCode.status).toBe('pending');
    expect(order.paymentCode.code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(order.cardId).toBeNull();

    const lookup = await h.api('POST', '/partner/payment-codes/lookup', {
      token: cashierToken,
      body: { code: order.paymentCode.code.toLowerCase().replace('-', ' ') },
    });
    expect(lookup.status).toBe(200);
    expect(lookup.body.state).toBe('pending');
    expect(lookup.body.amountMinor).toBe(AMOUNT);
    expect(lookup.body.customerMaskedName).toMatch(/\*/);
    expect(JSON.stringify(lookup.body)).not.toContain('Test Customer');

    const redeemed = await redeem(order.paymentCode.id);
    expect(redeemed.status).toBe(200);
    expect(redeemed.body.amountMinor).toBe(AMOUNT);
    const cardId = redeemed.body.cardId as string;

    const paid = await h.api('GET', `/orders/${order.id}`, { token: customer.token });
    expect(paid.body.status).toBe('paid');
    expect(paid.body.cardId).toBe(cardId);
    expect(paid.body.paymentCode.status).toBe('paid');

    const list = await h.api('GET', '/cards', { token: customer.token });
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].balanceMinor).toBe(AMOUNT);
    expect(list.body.items[0].maskedCode).toMatch(/^\*{4}-\*{4}-\*{4}-[A-Z0-9]{4}$/);
    expect(JSON.stringify(list.body)).not.toMatch(/"code"/);

    const detail = await h.api('GET', `/cards/${cardId}`, { token: customer.token });
    expect(detail.body.history).toEqual([
      expect.objectContaining({ type: 'issued', amountMinor: AMOUNT, balanceAfterMinor: AMOUNT }),
    ]);

    const reveal = await h.api('POST', `/cards/${cardId}/reveal`, { token: customer.token });
    expect(reveal.status).toBe(200);
    expect(reveal.headers['cache-control']).toBe('no-store');
    expect(reveal.body.code).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
    expect(reveal.body.code.slice(-4)).toBe(list.body.items[0].maskedCode.slice(-4));

    const [card] = await h.db.db.select().from(giftCards).where(eq(giftCards.id, cardId));
    expect(card?.codeEncrypted).not.toContain(reveal.body.code);
    expect(card?.balanceMinor).toBe(BigInt(AMOUNT));

    const issueTx = await h.db.db
      .select()
      .from(ledgerTransactions)
      .where(sql`${ledgerTransactions.referenceType} = 'gift_card' AND ${ledgerTransactions.referenceId} = ${cardId}`);
    expect(issueTx).toHaveLength(1);

    const audits = await h.db.db.select().from(auditLogs).where(eq(auditLogs.targetId, order.paymentCode.id));
    expect(audits.some((a) => a.action === 'partner.code.redeem' && a.outcome === 'success')).toBe(true);
    const revealAudit = await h.db.db.select().from(auditLogs).where(eq(auditLogs.targetId, cardId));
    expect(revealAudit.some((a) => a.action === 'card.code_reveal')).toBe(true);
    expect(JSON.stringify(audits) + JSON.stringify(revealAudit)).not.toContain(reveal.body.code);

    const events = await h.db.db.select().from(outboxEvents).where(eq(outboxEvents.aggregateId, order.id));
    expect(events.map((e) => e.eventType)).toContain('ORDER_PAID_BY_PARTNER');

    const redemptions = await h.api('GET', '/partner/redemptions', { token: cashierToken });
    expect(redemptions.body.items.some((i: { paymentCodeId: string }) => i.paymentCodeId === order.paymentCode.id)).toBe(true);

    expect((await checkLedgerInvariants(h.db.db)).findings).toEqual([]);
  });

  it('survives a double-press: same key replays, a new key is rejected, exactly one card exists', async () => {
    const customer = await h.customerLogin();
    const order = await createCashOrder(customer.token);
    const key = idemKey('redeem');

    const first = await redeem(order.paymentCode.id, key);
    const replay = await redeem(order.paymentCode.id, key);
    const second = await redeem(order.paymentCode.id);

    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(first.body);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('ALREADY_REDEEMED');

    const cards = await h.db.db.select().from(giftCards).where(eq(giftCards.orderId, order.id));
    expect(cards).toHaveLength(1);
  });

  it('serializes a concurrent Redeem race into exactly one success', async () => {
    const customer = await h.customerLogin();
    const order = await createCashOrder(customer.token);
    const sharedKey = idemKey('race');

    const results = await Promise.all([
      ...Array.from({ length: 8 }, () => redeem(order.paymentCode.id)),
      ...Array.from({ length: 4 }, () => redeem(order.paymentCode.id, sharedKey)),
    ]);

    const successes = results.filter((r) => r.status === 200);
    const conflicts = results.filter((r) => r.status === 409);
    expect(successes.length).toBeGreaterThanOrEqual(1);
    expect(new Set(successes.map((r) => r.body.cardId)).size).toBe(1);
    expect(successes.length + conflicts.length).toBe(results.length);

    const cards = await h.db.db.select().from(giftCards).where(eq(giftCards.orderId, order.id));
    expect(cards).toHaveLength(1);
    const txs = await h.db.db
      .select()
      .from(ledgerTransactions)
      .where(sql`${ledgerTransactions.referenceType} = 'gift_card' AND ${ledgerTransactions.referenceId} = ${cards[0]?.id}`);
    expect(txs).toHaveLength(1);
    expect((await checkLedgerInvariants(h.db.db)).ok).toBe(true);
  });

  it('rejects idempotency key reuse with a different payload and requires the header', async () => {
    const customer = await h.customerLogin();
    const [productId] = h.seed.productIds;
    const key = idemKey('order');
    const a = await h.api('POST', '/orders', { token: customer.token, body: { productId, amountMinor: AMOUNT }, headers: { 'idempotency-key': key } });
    const replay = await h.api('POST', '/orders', { token: customer.token, body: { productId, amountMinor: AMOUNT }, headers: { 'idempotency-key': key } });
    const mismatch = await h.api('POST', '/orders', { token: customer.token, body: { productId, amountMinor: '6000000' }, headers: { 'idempotency-key': key } });
    const missing = await h.api('POST', '/orders', { token: customer.token, body: { productId, amountMinor: AMOUNT } });

    expect(a.status).toBe(201);
    expect(replay.body.id).toBe(a.body.id);
    expect(mismatch.status).toBe(422);
    expect(missing.status).toBe(400);
  });

  it('validates amounts server-side', async () => {
    const customer = await h.customerLogin();
    const [productId] = h.seed.productIds;
    for (const amountMinor of ['1', '999999999999', '-5', '10.5', '0']) {
      const res = await h.api('POST', '/orders', { token: customer.token, body: { productId, amountMinor }, headers: { 'idempotency-key': idemKey('bad') } });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
  });

  it('isolates realms: tokens and stub headers never cross over', async () => {
    const customer = await h.customerLogin();
    const order = await createCashOrder(customer.token);

    const partnerOnCustomerRoute = await h.api('GET', '/orders', { token: cashierToken });
    const partnerOnCards = await h.api('GET', '/cards', { token: cashierToken });
    const customerOnPartnerRoute = await h.api('POST', '/partner/payment-codes/lookup', { token: customer.token, body: { code: order.paymentCode.code } });
    const customerRedeem = await redeem(order.paymentCode.id, idemKey('x'), customer.token);
    const anonymous = await h.api('GET', '/orders');
    const stubHeaders = await h.api('GET', '/orders', {
      headers: { 'x-gifty-actor-id': customer.userId, 'x-gifty-actor-realm': 'customer', 'x-gifty-actor-role': 'customer' },
    });
    const garbage = await h.api('GET', '/orders', { token: 'not-a-real-token' });

    expect(partnerOnCustomerRoute.status).toBe(403);
    expect(partnerOnCards.status).toBe(403);
    expect(customerOnPartnerRoute.status).toBe(403);
    expect(customerRedeem.status).toBe(403);
    expect(anonymous.status).toBe(401);
    expect(stubHeaders.status).toBe(401);
    expect(garbage.status).toBe(401);

    const [row] = await h.db.db.select().from(orders).where(eq(orders.id, order.id));
    expect(row?.status).toBe('pending_payment');
  });

  it('prevents IDOR across customers and across partners', async () => {
    const alice = await h.customerLogin();
    const bob = await h.customerLogin();
    const order = await createCashOrder(alice.token);
    const redeemed = await redeem(order.paymentCode.id);
    const cardId = redeemed.body.cardId as string;

    expect((await h.api('GET', `/orders/${order.id}`, { token: bob.token })).status).toBe(404);
    expect((await h.api('GET', `/cards/${cardId}`, { token: bob.token })).status).toBe(404);
    expect((await h.api('POST', `/cards/${cardId}/reveal`, { token: bob.token })).status).toBe(404);
    expect((await h.api('GET', '/cards', { token: bob.token })).body.items).toEqual([]);

    const other = await h.createPartner({ dailyLimitMinor: 10n ** 12n, totalLimitMinor: 10n ** 12n });
    const otherToken = await h.staffToken({ partnerId: other.partnerId, shopId: other.shopId });
    const peek = await h.api('POST', '/partner/payment-codes/lookup', { token: otherToken, body: { code: order.paymentCode.code } });
    expect(peek.body).toEqual({ state: 'paid' });
    const history = await h.api('GET', '/partner/redemptions', { token: otherToken });
    expect(history.body.items).toEqual([]);
  });

  it('enforces partner cash limits (unset = rejected, daily cap)', async () => {
    const customer = await h.customerLogin();

    const unset = await h.createPartner({ dailyLimitMinor: 0n, totalLimitMinor: 0n });
    const unsetToken = await h.staffToken({ partnerId: unset.partnerId, shopId: unset.shopId });
    const o1 = await createCashOrder(customer.token);
    const rejected = await redeem(o1.paymentCode.id, idemKey('r'), unsetToken);
    expect(rejected.status).toBe(403);
    expect(rejected.body.code).toBe('CASH_LIMIT_NOT_CONFIGURED');

    const capped = await h.createPartner({ dailyLimitMinor: 7_000_000n, totalLimitMinor: 100_000_000n });
    const cappedToken = await h.staffToken({ partnerId: capped.partnerId, shopId: capped.shopId });
    const o2 = await createCashOrder(customer.token);
    const o3 = await createCashOrder(customer.token);
    expect((await redeem(o2.paymentCode.id, idemKey('r'), cappedToken)).status).toBe(200);
    const over = await redeem(o3.paymentCode.id, idemKey('r'), cappedToken);
    expect(over.status).toBe(409);
    expect(over.body.code).toBe('CASH_LIMIT_EXCEEDED');

    const [stillPending] = await h.db.db.select().from(orders).where(eq(orders.id, o3.id));
    expect(stillPending?.status).toBe('pending_payment');
  });

  it('refuses expired codes and marks the order expired', async () => {
    const customer = await h.customerLogin();
    const order = await createCashOrder(customer.token);
    await h.db.db
      .update(partnerPaymentCodes)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(partnerPaymentCodes.id, order.paymentCode.id));

    const lookup = await h.api('POST', '/partner/payment-codes/lookup', { token: cashierToken, body: { code: order.paymentCode.code } });
    expect(lookup.body.state).toBe('expired');
    const res = await redeem(order.paymentCode.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PAYMENT_CODE_EXPIRED');
    const [row] = await h.db.db.select().from(orders).where(eq(orders.id, order.id));
    expect(row?.status).toBe('expired');
    expect(await h.db.db.select().from(giftCards).where(eq(giftCards.orderId, order.id))).toHaveLength(0);
  });

  it('locks partner code lookups after repeated invalid codes', async () => {
    const token = await h.staffToken();
    let last = 200;
    for (let i = 0; i < 12; i += 1) {
      const res = await h.api('POST', '/partner/payment-codes/lookup', { token, body: { code: `ZZZZ${i}-ZZZZZ` } });
      last = res.status;
    }
    expect(last).toBe(429);
  });

  describe('online (stub provider) path', () => {
    it('issues exactly one card, tolerates duplicate webhooks and rejects forged ones', async () => {
      const customer = await h.customerLogin();
      const [productId] = h.seed.productIds;
      const created = await h.api('POST', '/orders', { token: customer.token, body: { productId, amountMinor: AMOUNT }, headers: { 'idempotency-key': idemKey('o') } });
      const orderId = created.body.id as string;

      const started = await h.api('POST', `/orders/${orderId}/pay/online`, { token: customer.token, body: { rail: 'syriatel_cash' }, headers: { 'idempotency-key': idemKey('p') } });
      expect(started.status).toBe(200);
      expect(started.body.paymentIntent.mode).toBe('stub');

      const forged = await h.api('POST', '/payments/webhooks/stub', {
        rawBody: JSON.stringify({ id: 'evt_forged_00000001', type: 'payment.succeeded', providerIntentId: 'x', amountMinor: AMOUNT, currencyCode: 'SYP' }),
        headers: { 'x-gifty-signature': 't=1,v1=deadbeef' },
      });
      expect(forged.status).toBeGreaterThanOrEqual(400);
      const unsigned = await h.api('POST', '/payments/webhooks/stub', { rawBody: '{}' });
      expect(unsigned.status).toBeGreaterThanOrEqual(400);

      const sim1 = await h.api('POST', `/orders/${orderId}/pay/online/simulate`, { token: customer.token, body: { outcome: 'succeeded' } });
      const sim2 = await h.api('POST', `/orders/${orderId}/pay/online/simulate`, { token: customer.token, body: { outcome: 'succeeded' } });
      expect(sim1.body.status).toBe('paid');
      expect(sim2.body.status).toBe('paid');
      expect(sim1.body.cardId).toBe(sim2.body.cardId);

      expect(await h.db.db.select().from(giftCards).where(eq(giftCards.orderId, orderId))).toHaveLength(1);
      const events = await h.db.db.select().from(outboxEvents).where(eq(outboxEvents.aggregateId, orderId));
      expect(events.filter((e) => e.eventType === 'ORDER_PAID_ONLINE')).toHaveLength(1);
      expect((await checkLedgerInvariants(h.db.db)).ok).toBe(true);
    });

    it('does not issue a card for a failed payment', async () => {
      const customer = await h.customerLogin();
      const [productId] = h.seed.productIds;
      const created = await h.api('POST', '/orders', { token: customer.token, body: { productId, amountMinor: AMOUNT }, headers: { 'idempotency-key': idemKey('o') } });
      await h.api('POST', `/orders/${created.body.id}/pay/online`, { token: customer.token, body: { rail: 'bank_card' }, headers: { 'idempotency-key': idemKey('p') } });
      const sim = await h.api('POST', `/orders/${created.body.id}/pay/online/simulate`, { token: customer.token, body: { outcome: 'failed' } });
      expect(sim.body.status).not.toBe('paid');
      expect(await h.db.db.select().from(giftCards).where(eq(giftCards.orderId, created.body.id))).toHaveLength(0);
    });
  });

  it('rejects wrong OTPs and consumed challenges', async () => {
    const phone = '+963955555555';
    const requested = await h.api('POST', '/auth/otp/request', { body: { channel: 'sms', destination: phone } });
    const wrong = await h.api('POST', '/auth/otp/verify', { body: { channel: 'sms', destination: phone, code: requested.body.devCode === '000000' ? '111111' : '000000' } });
    expect(wrong.status).toBe(401);
    const ok = await h.api('POST', '/auth/otp/verify', { body: { channel: 'sms', destination: phone, code: requested.body.devCode } });
    expect(ok.status).toBeLessThan(300);
    const reuse = await h.api('POST', '/auth/otp/verify', { body: { channel: 'sms', destination: phone, code: requested.body.devCode } });
    expect(reuse.status).toBe(401);
  });

  it('rejects partner login with a bad password, bad TOTP, and replayed TOTP', async () => {
    const staff = await h.createPartnerStaff({ partnerId: h.seed.partnerId, shopId: h.seed.shopId });
    const badPassword = await h.partnerLogin(staff.email, 'wrong-password', staff.totpSecret);
    const badTotp = await h.api('POST', '/auth/partner/login', { body: { email: staff.email, password: staff.password, totpCode: '000000' } });
    expect(badPassword.status).toBe(401);
    expect(badTotp.status).toBe(401);
    expect(badPassword.body.code).toBe('INVALID_CREDENTIALS');

    const good = await h.partnerLogin(staff.email, staff.password, staff.totpSecret);
    expect(good.status).toBeLessThan(300);
    const replay = await h.partnerLogin(staff.email, staff.password, staff.totpSecret);
    expect(replay.status).toBe(401);
  });
});
