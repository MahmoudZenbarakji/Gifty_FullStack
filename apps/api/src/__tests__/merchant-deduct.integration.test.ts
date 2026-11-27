import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totpCode } from '@gifty/domain';
import {
  auditLogs,
  cardDeductions,
  checkLedgerInvariants,
  giftCards,
  ledgerEntries,
  ledgerTransactions,
  merchantBranches,
  outboxEvents,
} from '@gifty/db';
import { idemKey, SEED_DEFAULTS, startHarness, type Harness } from './harness';

describe.skipIf(!process.env.DATABASE_URL)('Phase 3 merchant card lookup + deduct', () => {
  let h: Harness;
  let cashier: string;

  beforeAll(async () => {
    h = await startHarness();
    cashier = await h.merchantToken();
  });

  afterAll(async () => {
    await h?.stop();
  });

  const lookup = (code: string, token = cashier) =>
    h.api('POST', '/merchant/cards/lookup', { token, body: { code } });

  const deduct = (
    cardId: string,
    amountMinor: string,
    options: { token?: string; key?: string; body?: Record<string, unknown> } = {},
  ) =>
    h.api('POST', `/merchant/cards/${cardId}/deduct`, {
      token: options.token ?? cashier,
      body: { amountMinor, ...(options.body ?? {}) },
      headers: { 'idempotency-key': options.key ?? idemKey('deduct') },
    });

  const cardRow = async (cardId: string) => {
    const [row] = await h.db.db.select().from(giftCards).where(eq(giftCards.id, cardId));
    if (!row) throw new Error('card missing');
    return row;
  };

  const deductionCount = async (cardId: string) => {
    const rows = await h.db.db.select().from(cardDeductions).where(eq(cardDeductions.giftCardId, cardId));
    return rows.length;
  };

  describe('merchant staff login', () => {
    it('signs in with password + TOTP and returns branch-scoped profile; /me matches', async () => {
      const staff = await h.createMerchantStaff({ merchantId: h.seed.merchantId, branchId: h.seed.branchId });
      const login = await h.merchantLogin(staff.email, staff.password, staff.totpSecret);
      expect(login.status).toBe(200);
      expect(login.body.user).toMatchObject({
        realm: 'merchant_staff',
        role: 'merchant_cashier',
        merchantId: h.seed.merchantId,
        branchId: h.seed.branchId,
      });
      const me = await h.api('GET', '/merchant/me', { token: login.body.token });
      expect(me.status).toBe(200);
      expect(me.body.merchantNameEn).toBe('Demo Cafe');
      expect(me.body.branchNameEn).toBe('Damascus Branch');
    });

    it('rejects a wrong password, a wrong TOTP, a replayed TOTP and a missing TOTP', async () => {
      const staff = await h.createMerchantStaff({ merchantId: h.seed.merchantId, branchId: h.seed.branchId });
      const badPassword = await h.merchantLogin(staff.email, 'wrong-password', staff.totpSecret);
      expect(badPassword.status).toBe(401);
      const badTotp = await h.api('POST', '/auth/merchant/login', {
        body: { email: staff.email, password: staff.password, totpCode: totpCode(staff.totpSecret) === '000000' ? '111111' : '000000' },
      });
      expect(badTotp.status).toBe(401);
      const noTotp = await h.api('POST', '/auth/merchant/login', {
        body: { email: staff.email, password: staff.password },
      });
      expect(noTotp.status).toBe(400);

      const first = await h.merchantLogin(staff.email, staff.password, staff.totpSecret);
      expect(first.status).toBe(200);
      const replay = await h.merchantLogin(staff.email, staff.password, staff.totpSecret);
      expect(replay.status).toBe(401);
    });

    it('locks the account after repeated failures', async () => {
      const staff = await h.createMerchantStaff({ merchantId: h.seed.merchantId, branchId: h.seed.branchId });
      for (let i = 0; i < 5; i += 1) {
        const res = await h.merchantLogin(staff.email, 'nope-nope', staff.totpSecret);
        expect(res.status).toBe(401);
      }
      const locked = await h.merchantLogin(staff.email, staff.password, staff.totpSecret);
      expect(locked.status).toBe(429);
    });

    it('refuses a cashier without a branch grant', async () => {
      const staff = await h.createMerchantStaff({ merchantId: h.seed.merchantId, branchId: null });
      const login = await h.merchantLogin(staff.email, staff.password, staff.totpSecret);
      expect(login.status).toBe(401);
    });

    it('allows a merchant admin without a branch', async () => {
      const staff = await h.createMerchantStaff({
        merchantId: h.seed.merchantId,
        branchId: null,
        role: 'merchant_admin',
      });
      const login = await h.merchantLogin(staff.email, staff.password, staff.totpSecret);
      expect(login.status).toBe(200);
      expect(login.body.user.branchId).toBeNull();
    });
  });

  describe('realm isolation', () => {
    it('keeps merchant, partner, customer and anonymous callers apart', async () => {
      const partnerToken = await h.staffToken();
      const customer = await h.customerLogin();
      const { cardId, code } = await h.issueCard({});

      for (const token of [partnerToken, customer.token]) {
        expect((await lookup(code, token)).status).toBe(403);
        expect((await deduct(cardId, '100', { token })).status).toBe(403);
        expect((await h.api('GET', '/merchant/deductions', { token })).status).toBe(403);
      }
      const anonymous = await h.api('POST', '/merchant/cards/lookup', { body: { code } });
      expect(anonymous.status).toBe(401);

      expect((await h.api('GET', '/partner/redemptions', { token: cashier })).status).toBe(403);
      expect((await h.api('GET', '/cards', { token: cashier })).status).toBe(403);
      expect((await h.api('GET', '/orders', { token: cashier })).status).toBe(403);

      const partnerStaff = await h.createPartnerStaff({ partnerId: h.seed.partnerId, shopId: h.seed.shopId });
      const crossLogin = await h.api('POST', '/auth/merchant/login', {
        body: { email: partnerStaff.email, password: partnerStaff.password, totpCode: totpCode(partnerStaff.totpSecret) },
      });
      expect(crossLogin.status).toBe(401);
      const merchantStaff = await h.createMerchantStaff({ merchantId: h.seed.merchantId, branchId: h.seed.branchId });
      const crossLogin2 = await h.api('POST', '/auth/partner/login', {
        body: {
          email: merchantStaff.email,
          password: merchantStaff.password,
          totpCode: totpCode(merchantStaff.totpSecret),
        },
      });
      expect(crossLogin2.status).toBe(401);
    });
  });

  describe('lookup', () => {
    it('shows only the card balance, tolerates formatting/QR prefix, and audits each lookup', async () => {
      const { cardId, code } = await h.issueCard({ amountMinor: 7_500_000n });
      const messy = `gifty:card:${code.toLowerCase().replaceAll('-', ' ')}`;
      const res = await lookup(messy);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        state: 'valid',
        cardId,
        balanceMinor: '7500000',
        faceValueMinor: '7500000',
        currencyCode: 'SYP',
        canDeduct: true,
      });
      expect(res.body.maskedCode).toMatch(/^\*{4}-\*{4}-\*{4}-[A-Z2-9]{4}$/);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain(code);
      expect(serialized).not.toContain(h.seed.customerId);
      expect(serialized).not.toMatch(/owner|customer/i);

      const audits = await h.db.db.select().from(auditLogs).where(eq(auditLogs.targetId, cardId));
      expect(audits.some((a) => a.action === 'merchant.card.lookup' && a.outcome === 'success')).toBe(true);
      expect(JSON.stringify(audits)).not.toContain(code);
    });

    it('reports expired, fully used and malformed codes without leaking details', async () => {
      const expired = await h.issueCard({ expiresAt: new Date(Date.now() - 1000) });
      const expiredRes = await lookup(expired.code);
      expect(expiredRes.body).toMatchObject({ state: 'expired', canDeduct: false });

      const spent = await h.issueCard({ amountMinor: 1_000_000n });
      expect((await deduct(spent.cardId, '1000000')).status).toBe(200);
      expect((await lookup(spent.code)).body).toMatchObject({ state: 'fully_used', balanceMinor: '0', canDeduct: false });

      const malformed = await lookup('NOT-A-REAL-CODE');
      expect(malformed.body).toEqual({ state: 'invalid' });
    });

    it('throttles repeated invalid lookups per staff member', async () => {
      const token = await h.merchantToken();
      const statuses: number[] = [];
      for (let i = 0; i < 12; i += 1) {
        statuses.push((await lookup('ABCD-EFGH-JKMN-PQRS', token)).status);
      }
      expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
      expect(statuses[11]).toBe(429);
    });
  });

  describe('deduct', () => {
    it('supports partial use end-to-end: ledger, audit, outbox, receipt, customer history', async () => {
      const customer = await h.customerLogin();
      const { cardId, code } = await h.issueCard({ amountMinor: 5_000_000n, ownerId: customer.userId });

      const first = await deduct(cardId, '2000000', { body: { reference: 'POS-1001' } });
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        amountMinor: '2000000',
        balanceBeforeMinor: '5000000',
        balanceAfterMinor: '3000000',
        currencyCode: 'SYP',
        reference: 'POS-1001',
        branchId: h.seed.branchId,
        cardStatus: 'partially_used',
      });
      expect(first.body.receiptNumber).toMatch(/^GR-\d{8}$/);
      expect(new Date(first.body.spentAt).getTime()).toBeLessThanOrEqual(Date.now());
      expect(JSON.stringify(first.body)).not.toContain(code);

      let card = await cardRow(cardId);
      expect(card.balanceMinor).toBe(3_000_000n);
      expect(card.status).toBe('partially_used');

      const second = await deduct(cardId, '3000000');
      expect(second.status).toBe(200);
      expect(second.body.cardStatus).toBe('fully_used');
      card = await cardRow(cardId);
      expect(card.balanceMinor).toBe(0n);
      expect(card.status).toBe('fully_used');

      const txs = await h.db.db
        .select()
        .from(ledgerTransactions)
        .where(sql`${ledgerTransactions.referenceId} = ${cardId} AND ${ledgerTransactions.txType} = 'card_deduct'`);
      expect(txs).toHaveLength(2);
      for (const tx of txs) {
        const entries = await h.db.db.select().from(ledgerEntries).where(eq(ledgerEntries.transactionId, tx.id));
        const debit = entries.filter((e) => e.direction === 'debit').reduce((n, e) => n + e.amountMinor, 0n);
        const credit = entries.filter((e) => e.direction === 'credit').reduce((n, e) => n + e.amountMinor, 0n);
        expect(debit).toBe(credit);
        expect(entries).toHaveLength(2);
      }
      expect((await checkLedgerInvariants(h.db.db)).findings).toEqual([]);

      const audits = await h.db.db.select().from(auditLogs).where(eq(auditLogs.targetId, cardId));
      const deductAudits = audits.filter((a) => a.action === 'merchant.card.deduct' && a.outcome === 'success');
      expect(deductAudits).toHaveLength(2);
      expect(deductAudits[0]).toMatchObject({
        actorRealm: 'merchant_staff',
        tenantType: 'merchant',
        tenantId: h.seed.merchantId,
        branchOrShopId: h.seed.branchId,
      });
      const events = await h.db.db.select().from(outboxEvents).where(eq(outboxEvents.aggregateId, cardId));
      expect(events.filter((e) => e.eventType === 'CARD_DEDUCTED')).toHaveLength(2);

      const detail = await h.api('GET', `/cards/${cardId}`, { token: customer.token });
      expect(detail.status).toBe(200);
      expect(detail.body.balanceMinor).toBe('0');
      expect(detail.body.status).toBe('fully_used');
      expect(detail.body.history.map((i: { type: string }) => i.type)).toEqual(['issued', 'deduction', 'deduction']);
      expect(detail.body.history.map((i: { balanceAfterMinor: string }) => i.balanceAfterMinor)).toEqual([
        '5000000',
        '3000000',
        '0',
      ]);
      expect(detail.body.history[1]).toMatchObject({
        branchNameEn: 'Damascus Branch',
        receiptNumber: first.body.receiptNumber,
      });

      const receipt = await h.api('GET', `/merchant/deductions/${first.body.deductionId}`, { token: cashier });
      expect(receipt.status).toBe(200);
      expect(receipt.body).toEqual(first.body);
      const list = await h.api('GET', '/merchant/deductions', { token: cashier });
      expect(list.body.items.map((i: { deductionId: string }) => i.deductionId)).toContain(first.body.deductionId);
      expect(BigInt(list.body.todayTotalMinor)).toBeGreaterThanOrEqual(5_000_000n);
    });

    it('runs the whole journey from a customer purchase through partner cash to a merchant deduction', async () => {
      const customer = await h.customerLogin();
      const partnerToken = await h.staffToken();
      const [productId] = h.seed.productIds;
      const created = await h.api('POST', '/orders', {
        token: customer.token,
        body: { productId, amountMinor: '10000000' },
        headers: { 'idempotency-key': idemKey('order') },
      });
      const withCode = await h.api('POST', `/orders/${created.body.id}/pay/partner-cash`, {
        token: customer.token,
        headers: { 'idempotency-key': idemKey('cash') },
      });
      const redeemed = await h.api('POST', `/partner/payment-codes/${withCode.body.paymentCode.id}/redeem`, {
        token: partnerToken,
        headers: { 'idempotency-key': idemKey('redeem') },
      });
      expect(redeemed.status).toBe(200);
      const cardId = redeemed.body.cardId as string;
      const revealed = await h.api('POST', `/cards/${cardId}/reveal`, { token: customer.token });
      expect(revealed.status).toBe(200);

      const found = await lookup(revealed.body.code);
      expect(found.body).toMatchObject({ state: 'valid', cardId, balanceMinor: '10000000' });
      const spent = await deduct(cardId, '2500000');
      expect(spent.status).toBe(200);
      const detail = await h.api('GET', `/cards/${cardId}`, { token: customer.token });
      expect(detail.body.balanceMinor).toBe('7500000');
      expect(detail.body.history.at(-1)).toMatchObject({ type: 'deduction', amountMinor: '2500000' });
      expect((await checkLedgerInvariants(h.db.db)).findings).toEqual([]);
    });

    it('rejects overspending, zero, negative and fractional amounts without touching the balance', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 3_000_000n });
      const over = await deduct(cardId, '3000001');
      expect(over.status).toBe(409);
      expect(over.body.code).toBe('INSUFFICIENT_BALANCE');
      for (const bad of ['0', '-100', '1.5', 'abc', '']) {
        expect((await deduct(cardId, bad)).status).toBe(400);
      }
      expect((await cardRow(cardId)).balanceMinor).toBe(3_000_000n);
      expect(await deductionCount(cardId)).toBe(0);
      const audits = await h.db.db.select().from(auditLogs).where(eq(auditLogs.targetId, cardId));
      expect(audits.some((a) => a.action === 'merchant.card.deduct' && a.outcome === 'denied')).toBe(true);
    });

    it('rejects expired and fully used cards', async () => {
      const expired = await h.issueCard({ expiresAt: new Date(Date.now() - 1000) });
      const res = await deduct(expired.cardId, '100');
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CARD_EXPIRED');

      const spent = await h.issueCard({ amountMinor: 1_000_000n });
      await deduct(spent.cardId, '1000000');
      const again = await deduct(spent.cardId, '100');
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('CARD_FULLY_USED');
    });

    it('rejects blocked cards', async () => {
      const { cardId } = await h.issueCard({});
      await h.db.db.update(giftCards).set({ status: 'blocked' }).where(eq(giftCards.id, cardId));
      const res = await deduct(cardId, '100');
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CARD_BLOCKED');
    });

    it('requires an Idempotency-Key', async () => {
      const { cardId } = await h.issueCard({});
      const res = await h.api('POST', `/merchant/cards/${cardId}/deduct`, {
        token: cashier,
        body: { amountMinor: '100' },
      });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    });

    it('is safe to press twice: the same key replays the receipt and deducts once', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 4_000_000n });
      const key = idemKey('double-press');
      const first = await deduct(cardId, '1000000', { key });
      const second = await deduct(cardId, '1000000', { key });
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(second.body).toEqual(first.body);
      expect((await cardRow(cardId)).balanceMinor).toBe(3_000_000n);
      expect(await deductionCount(cardId)).toBe(1);

      const mismatch = await deduct(cardId, '2000000', { key });
      expect(mismatch.status).toBe(422);
      expect(mismatch.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect((await cardRow(cardId)).balanceMinor).toBe(3_000_000n);
    });

    it('collapses simultaneous duplicate presses with one key into a single deduction', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 4_000_000n });
      const key = idemKey('burst');
      const results = await Promise.all(Array.from({ length: 8 }, () => deduct(cardId, '500000', { key })));
      const receipts = new Set(results.filter((r) => r.status === 200).map((r) => r.body.deductionId));
      expect(receipts.size).toBe(1);
      expect(results.every((r) => r.status === 200 || r.status === 409)).toBe(true);
      expect(await deductionCount(cardId)).toBe(1);
      expect((await cardRow(cardId)).balanceMinor).toBe(3_500_000n);
    });

    it('never overspends under parallel deducts with different keys', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 5_000_000n });
      const tokens = await Promise.all([h.merchantToken(), h.merchantToken(), h.merchantToken()]);
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) => deduct(cardId, '1000000', { token: tokens[i % tokens.length] })),
      );
      const ok = results.filter((r) => r.status === 200);
      const rejected = results.filter((r) => r.status === 409);
      expect(ok).toHaveLength(5);
      expect(rejected).toHaveLength(7);
      expect(new Set(rejected.map((r) => r.body.code))).toEqual(new Set(['CARD_FULLY_USED']));
      const card = await cardRow(cardId);
      expect(card.balanceMinor).toBe(0n);
      expect(card.status).toBe('fully_used');
      expect(await deductionCount(cardId)).toBe(5);
      expect((await checkLedgerInvariants(h.db.db)).findings).toEqual([]);
    });

    it('keeps partial parallel deducts exact when the last one would overspend', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 2_500_000n });
      const results = await Promise.all(Array.from({ length: 6 }, () => deduct(cardId, '1000000')));
      expect(results.filter((r) => r.status === 200)).toHaveLength(2);
      expect(results.filter((r) => r.status === 409)).toHaveLength(4);
      expect((await cardRow(cardId)).balanceMinor).toBe(500_000n);
      expect((await checkLedgerInvariants(h.db.db)).findings).toEqual([]);
    });
  });

  describe('database guards', () => {
    it('refuses a negative balance and a deduction row that breaks the balance math', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 1_000_000n });
      await expect(
        h.db.db.update(giftCards).set({ balanceMinor: -1n }).where(eq(giftCards.id, cardId)),
      ).rejects.toThrow();
      await expect(
        h.db.db.update(giftCards).set({ status: 'fully_used' }).where(eq(giftCards.id, cardId)),
      ).rejects.toThrow();
    });

    it('keeps deductions append-only', async () => {
      const { cardId } = await h.issueCard({});
      const res = await deduct(cardId, '100');
      expect(res.status).toBe(200);
      const cause = async (run: () => Promise<unknown>): Promise<string> => {
        try {
          await run();
        } catch (error) {
          const inner = (error as { cause?: { message?: string } }).cause;
          return inner?.message ?? (error as Error).message;
        }
        return 'no error';
      };
      expect(
        await cause(() =>
          h.db.db.update(cardDeductions).set({ reference: 'tamper' }).where(eq(cardDeductions.id, res.body.deductionId)),
        ),
      ).toMatch(/append-only|permission denied/);
      expect(
        await cause(() => h.db.db.delete(cardDeductions).where(eq(cardDeductions.id, res.body.deductionId))),
      ).toMatch(/append-only|permission denied/);
    });

    it('refuses a deduction row that links a card to another merchant or a foreign branch', async () => {
      const other = await h.createMerchant();
      const { cardId } = await h.issueCard({});
      const { transactionId } = await (async () => {
        const res = await deduct(cardId, '100');
        const [row] = await h.db.db
          .select()
          .from(cardDeductions)
          .where(eq(cardDeductions.id, res.body.deductionId));
        return { transactionId: row?.ledgerTransactionId as string };
      })();
      const base = {
        deductedByUserId: h.seed.customerId,
        amountMinor: 1n,
        balanceBeforeMinor: 2n,
        balanceAfterMinor: 1n,
        currencyCode: 'SYP',
        ledgerTransactionId: transactionId,
        idempotencyKey: 'direct-insert',
      };
      await expect(
        h.db.db.insert(cardDeductions).values({
          ...base,
          giftCardId: cardId,
          merchantId: other.merchantId,
          branchId: other.branchId,
        }),
      ).rejects.toThrow();
      await expect(
        h.db.db.insert(cardDeductions).values({
          ...base,
          giftCardId: cardId,
          merchantId: h.seed.merchantId,
          branchId: other.branchId,
        }),
      ).rejects.toThrow();
    });
  });

  describe('cross-merchant isolation and IDOR', () => {
    it('treats another merchant card as unknown for lookup and 404 for deduct', async () => {
      const other = await h.createMerchant();
      const foreign = await h.issueCard({ merchantId: other.merchantId, productId: other.productId });
      const unknown = await lookup('ABCD-EFGH-JKMN-PQRS');
      const crossLookup = await lookup(foreign.code);
      expect(crossLookup.status).toBe(200);
      expect(crossLookup.body).toEqual({ state: 'invalid' });
      expect(crossLookup.body).toEqual(unknown.body);

      const crossDeduct = await deduct(foreign.cardId, '100');
      expect(crossDeduct.status).toBe(404);
      expect(crossDeduct.body.code).toBe('CARD_NOT_FOUND');
      expect((await cardRow(foreign.cardId)).balanceMinor).toBe(10_000_000n);
      expect(await deductionCount(foreign.cardId)).toBe(0);

      const audits = await h.db.db.select().from(auditLogs).where(eq(auditLogs.targetId, foreign.cardId));
      expect(
        audits.some(
          (a) => a.action === 'merchant.card.lookup' && (a.metadataJson as { reason?: string }).reason === 'other_merchant',
        ),
      ).toBe(true);
      expect(audits.some((a) => a.action === 'merchant.card.deduct' && a.outcome === 'denied')).toBe(true);

      const otherToken = await h.merchantToken({ merchantId: other.merchantId, branchId: other.branchId });
      const own = await lookup(foreign.code, otherToken);
      expect(own.body).toMatchObject({ state: 'valid', cardId: foreign.cardId });
      const mine = await lookup((await h.issueCard({})).code, otherToken);
      expect(mine.body).toEqual({ state: 'invalid' });
    });

    it('scopes receipts and lists by merchant and branch', async () => {
      const other = await h.createMerchant();
      const otherToken = await h.merchantToken({ merchantId: other.merchantId, branchId: other.branchId });
      const { cardId } = await h.issueCard({});
      const done = await deduct(cardId, '100');
      const id = done.body.deductionId as string;

      expect((await h.api('GET', `/merchant/deductions/${id}`, { token: otherToken })).status).toBe(404);
      const otherList = await h.api('GET', '/merchant/deductions', { token: otherToken });
      expect(otherList.body.items).toEqual([]);

      const [secondBranch] = await h.db.db
        .select()
        .from(merchantBranches)
        .where(eq(merchantBranches.id, h.seed.secondBranchId));
      expect(secondBranch?.merchantId).toBe(h.seed.merchantId);
      const secondBranchToken = await h.merchantToken({ merchantId: h.seed.merchantId, branchId: h.seed.secondBranchId });
      expect((await h.api('GET', `/merchant/deductions/${id}`, { token: secondBranchToken })).status).toBe(404);
      const secondList = await h.api('GET', '/merchant/deductions', { token: secondBranchToken });
      expect(secondList.body.items.map((i: { deductionId: string }) => i.deductionId)).not.toContain(id);

      const adminToken = await h.merchantToken({
        merchantId: h.seed.merchantId,
        branchId: null,
        role: 'merchant_admin',
      });
      expect((await h.api('GET', `/merchant/deductions/${id}`, { token: adminToken })).status).toBe(200);
      const adminList = await h.api('GET', '/merchant/deductions', { token: adminToken });
      expect(adminList.body.items.map((i: { deductionId: string }) => i.deductionId)).toContain(id);

      const manager = await h.merchantToken({
        merchantId: h.seed.merchantId,
        branchId: h.seed.branchId,
        role: 'merchant_branch_manager',
      });
      expect((await h.api('GET', `/merchant/deductions/${id}`, { token: manager })).status).toBe(200);

      const garbage = await h.api('GET', '/merchant/deductions/not-a-uuid', { token: cashier });
      expect(garbage.status).toBe(400);
    });

    it('pins cashiers to their branch and makes admins choose one of their own', async () => {
      const other = await h.createMerchant();
      const { cardId } = await h.issueCard({ amountMinor: 5_000_000n });

      const wrongBranch = await deduct(cardId, '100', { body: { branchId: h.seed.secondBranchId } });
      expect(wrongBranch.status).toBe(403);
      expect(wrongBranch.body.code).toBe('BRANCH_SCOPE_VIOLATION');

      const adminToken = await h.merchantToken({
        merchantId: h.seed.merchantId,
        branchId: null,
        role: 'merchant_admin',
      });
      const needsBranch = await deduct(cardId, '100', { token: adminToken });
      expect(needsBranch.status).toBe(400);
      expect(needsBranch.body.code).toBe('BRANCH_REQUIRED');

      const foreignBranch = await deduct(cardId, '100', { token: adminToken, body: { branchId: other.branchId } });
      expect(foreignBranch.status).toBe(403);
      expect(foreignBranch.body.code).toBe('BRANCH_NOT_ACTIVE');

      const ok = await deduct(cardId, '100', { token: adminToken, body: { branchId: h.seed.secondBranchId } });
      expect(ok.status).toBe(200);
      expect(ok.body.branchId).toBe(h.seed.secondBranchId);
      expect(await deductionCount(cardId)).toBe(1);
    });

    it('lists only the own branch for cashiers and every active branch of the merchant for admins', async () => {
      const own = await h.api('GET', '/merchant/branches', { token: cashier });
      expect(own.body.items.map((b: { id: string }) => b.id)).toEqual([h.seed.branchId]);
      const adminToken = await h.merchantToken({
        merchantId: h.seed.merchantId,
        branchId: null,
        role: 'merchant_admin',
      });
      const all = await h.api('GET', '/merchant/branches', { token: adminToken });
      expect(all.body.items.map((b: { id: string }) => b.id).sort()).toEqual(
        [h.seed.branchId, h.seed.secondBranchId].sort(),
      );
    });

    it('does not let one staff member replay another staff member idempotency key', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 4_000_000n });
      const key = idemKey('shared');
      const mine = await deduct(cardId, '1000000', { key });
      const otherCashier = await h.merchantToken();
      const theirs = await deduct(cardId, '1000000', { key, token: otherCashier });
      expect(mine.status).toBe(200);
      expect(theirs.status).toBe(200);
      expect(theirs.body.deductionId).not.toBe(mine.body.deductionId);
      expect(await deductionCount(cardId)).toBe(2);
    });
  });

  describe('seed and invariants', () => {
    it('lets the documented seed cashier sign in and spend the seeded demo card', async () => {
      const login = await h.merchantLogin(
        SEED_DEFAULTS.merchantCashierEmail,
        SEED_DEFAULTS.merchantPassword,
        SEED_DEFAULTS.merchantTotpSecret,
      );
      expect(login.status).toBe(200);
      expect(login.body.user).toMatchObject({ role: 'merchant_cashier', branchId: h.seed.branchId });
      const found = await lookup(SEED_DEFAULTS.demoCardCode, login.body.token);
      expect(found.body).toMatchObject({
        state: 'valid',
        cardId: h.seed.demoCardId,
        balanceMinor: SEED_DEFAULTS.demoCardFaceMinor.toString(),
      });
      const res = await deduct(found.body.cardId, '1000000', { token: login.body.token });
      expect(res.status).toBe(200);
      expect((await checkLedgerInvariants(h.db.db)).findings).toEqual([]);
    });

    it('lets the invariant checker catch a balance that drifted from the deduction history', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 1_000_000n });
      await deduct(cardId, '400000');
      await h.db.db.execute(sql`UPDATE gift_cards SET balance_minor = 500000 WHERE id = ${cardId}`);
      const report = await checkLedgerInvariants(h.db.db);
      expect(report.findings.map((f) => f.check)).toEqual(
        expect.arrayContaining(['card_balance_vs_deductions', 'liability_vs_card_balances']),
      );
      await h.db.db.execute(sql`UPDATE gift_cards SET balance_minor = 600000 WHERE id = ${cardId}`);
      expect((await checkLedgerInvariants(h.db.db)).findings).toEqual([]);
    });
  });
});
