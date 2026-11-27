import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  approvalRequests,
  auditLogs,
  cardBalanceCorrections,
  checkLedgerInvariants,
  giftCards,
  ledgerAccounts,
  ledgerEntries,
  ledgerTransactions,
  outboxEvents,
  sessions,
} from '@gifty/db';
import { totpCode } from '@gifty/domain';
import { idemKey, SEED_DEFAULTS, startHarness, type ApiResponse, type Harness } from './harness';

const REASON = 'Customer complaint #4411: cashier keyed the wrong amount';

describe.skipIf(!process.env.DATABASE_URL)('Phase 4 company admin + maker-checker corrections', () => {
  let h: Harness;
  let requester: { token: string; userId: string };
  let approver: { token: string; userId: string };
  let merchantToken: string;
  let cashierToken: string;

  beforeAll(async () => {
    h = await startHarness();
    requester = await h.adminToken('company_operations');
    approver = await h.adminToken('company_finance');
    merchantToken = await h.merchantToken();
    cashierToken = await h.staffToken();
  });

  afterAll(async () => {
    await h?.stop();
  });

  const request = (token: string, body: Record<string, unknown>, key = idemKey('req')) =>
    h.api('POST', '/admin/approvals', { token, body, headers: { 'idempotency-key': key } });
  const approve = (token: string, id: string, key = idemKey('approve'), body: Record<string, unknown> = {}) =>
    h.api('POST', `/admin/approvals/${id}/approve`, { token, body, headers: { 'idempotency-key': key } });
  const reject = (token: string, id: string, reason = 'Not supported by the receipts on file') =>
    h.api('POST', `/admin/approvals/${id}/reject`, { token, body: { reason } });
  const cancel = (token: string, id: string) => h.api('POST', `/admin/approvals/${id}/cancel`, { token, body: {} });
  const deduct = (cardId: string, amountMinor: string) =>
    h.api('POST', `/merchant/cards/${cardId}/deduct`, {
      token: merchantToken,
      body: { amountMinor },
      headers: { 'idempotency-key': idemKey('deduct') },
    });
  const cardRow = async (cardId: string) => {
    const [card] = await h.db.db.select().from(giftCards).where(eq(giftCards.id, cardId));
    if (!card) throw new Error('card missing');
    return card;
  };
  const expectLedgerOk = async () => {
    const result = await checkLedgerInvariants(h.db.db);
    expect(result.findings).toEqual([]);
    expect(result.ok).toBe(true);
  };
  const ledgerLines = async (txId: string) =>
    h.db.db
      .select({ code: ledgerAccounts.code, direction: ledgerEntries.direction, amount: ledgerEntries.amountMinor })
      .from(ledgerEntries)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
      .where(eq(ledgerEntries.transactionId, txId))
      .orderBy(ledgerEntries.direction);
  const expectError = (res: ApiResponse, status: number, code: string) => {
    expect({ status: res.status, code: res.body?.code }).toEqual({ status, code });
  };

  /** Customer pays a cash order at the seeded partner shop; returns the issued card + payment code. */
  async function partnerRedeemedCard(amountMinor = '3000000') {
    const customer = await h.customerLogin();
    const created = await h.api('POST', '/orders', {
      token: customer.token,
      body: { productId: h.seed.productIds[0], amountMinor },
      headers: { 'idempotency-key': idemKey('order') },
    });
    expect(created.status).toBe(201);
    const withCode = await h.api('POST', `/orders/${created.body.id}/pay/partner-cash`, {
      token: customer.token,
      headers: { 'idempotency-key': idemKey('cash') },
    });
    expect(withCode.status).toBe(200);
    const redeemed = await h.api('POST', `/partner/payment-codes/${withCode.body.paymentCode.id}/redeem`, {
      token: cashierToken,
      headers: { 'idempotency-key': idemKey('redeem') },
    });
    expect(redeemed.status).toBe(200);
    return {
      customer,
      cardId: redeemed.body.cardId as string,
      paymentCodeId: withCode.body.paymentCode.id as string,
      orderId: created.body.id as string,
    };
  }

  describe('admin realm login', () => {
    it('signs the seeded admins in with password + TOTP; /admin/me reports role and permissions', async () => {
      const login = await h.adminLogin(
        SEED_DEFAULTS.adminRequesterEmail,
        SEED_DEFAULTS.adminPassword,
        SEED_DEFAULTS.adminRequesterTotpSecret,
      );
      expect(login.status).toBe(200);
      expect(login.body.user).toMatchObject({ realm: 'company_admin', role: 'company_operations' });
      expect(login.body.user.id).toBe(h.seed.adminRequesterId);

      const me = await h.api('GET', '/admin/me', { token: login.body.token });
      expect(me.status).toBe(200);
      expect(me.body).toMatchObject({ realm: 'company_admin', role: 'company_operations', idleTimeoutMinutes: 30 });
      expect(me.body.permissions).toContain('admin:approvals:decide');

      const second = await h.adminLogin(
        SEED_DEFAULTS.adminApproverEmail,
        SEED_DEFAULTS.adminPassword,
        SEED_DEFAULTS.adminApproverTotpSecret,
      );
      expect(second.status).toBe(200);
      expect(second.body.user.id).toBe(h.seed.adminApproverId);
      expect(second.body.user.role).toBe('company_finance');
    });

    it('requires a valid TOTP code and rejects other realms on the admin login', async () => {
      const staff = await h.createAdminStaff();
      const wrong = totpCode(staff.totpSecret) === '000000' ? '111111' : '000000';
      const badTotp = await h.api('POST', '/auth/admin/login', {
        body: { email: staff.email, password: staff.password, totpCode: wrong },
      });
      expect(badTotp.status).toBe(401);
      const missing = await h.api('POST', '/auth/admin/login', { body: { email: staff.email, password: staff.password } });
      expect(missing.status).toBe(400);
      const badPassword = await h.adminLogin(staff.email, 'not-the-password-123', staff.totpSecret);
      expect(badPassword.status).toBe(401);

      const merchantStaff = await h.createMerchantStaff({ merchantId: h.seed.merchantId, branchId: h.seed.branchId });
      const crossRealm = await h.adminLogin(merchantStaff.email, merchantStaff.password, merchantStaff.totpSecret);
      expect(crossRealm.status).toBe(401);
    });

    it('enforces the IP allowlist on login and on every admin route, and audits the denial', async () => {
      const staff = await h.createAdminStaff();
      const foreign = { 'x-forwarded-for': '203.0.113.9' };
      const login = await h.adminLogin(staff.email, staff.password, staff.totpSecret, foreign);
      expect(login.status).toBe(403);

      const me = await h.api('GET', '/admin/me', { token: requester.token, headers: foreign });
      expect(me.status).toBe(403);

      // The denial audit row is written best-effort after the 403 is returned.
      await vi.waitFor(async () => {
        const denied = await h.db.db
          .select()
          .from(auditLogs)
          .where(and(eq(auditLogs.action, 'admin.ip_denied'), eq(auditLogs.ipAddress, '203.0.113.9')));
        expect(denied.length).toBeGreaterThanOrEqual(2);
      });
    });

    it('expires an admin session after the idle timeout', async () => {
      const admin = await h.adminToken('company_auditor');
      expect((await h.api('GET', '/admin/me', { token: admin.token })).status).toBe(200);
      await h.db.db
        .update(sessions)
        .set({ lastSeenAt: sql`now() - interval '31 minutes'` })
        .where(eq(sessions.userId, admin.userId));
      expect((await h.api('GET', '/admin/me', { token: admin.token })).status).toBe(401);
      const [row] = await h.db.db.select().from(sessions).where(eq(sessions.userId, admin.userId));
      expect(row?.revokedAt).not.toBeNull();
    });
  });

  describe('realm isolation and permissions', () => {
    it('refuses anonymous, customer, merchant and partner tokens on admin routes', async () => {
      const customer = await h.customerLogin();
      for (const route of ['/admin/me', '/admin/overview', '/admin/approvals', '/admin/audit-logs']) {
        expect((await h.api('GET', route)).status).toBe(401);
        expect((await h.api('GET', route, { token: customer.token })).status).toBe(403);
        expect((await h.api('GET', route, { token: merchantToken })).status).toBe(403);
        expect((await h.api('GET', route, { token: cashierToken })).status).toBe(403);
      }
      const { cardId } = await h.issueCard({});
      const forged = await request(merchantToken, {
        type: 'balance_adjustment',
        cardId,
        direction: 'credit',
        amountMinor: '100',
        reason: REASON,
      });
      expect(forged.status).toBe(403);
    });

    it('refuses admin tokens on merchant, partner and customer routes', async () => {
      expect((await h.api('GET', '/merchant/me', { token: requester.token })).status).toBe(403);
      expect((await h.api('GET', '/partner/redemptions', { token: requester.token })).status).toBe(403);
      expect((await h.api('GET', '/cards', { token: requester.token })).status).toBe(403);
    });

    it('lets an auditor read but not request, and support request but not decide', async () => {
      const auditor = await h.adminToken('company_auditor');
      const support = await h.adminToken('company_support');
      const { cardId } = await h.issueCard({});
      expect((await h.api('GET', '/admin/audit-logs', { token: auditor.token })).status).toBe(200);
      const auditorRequest = await request(auditor.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'credit',
        amountMinor: '100',
        reason: REASON,
      });
      expect(auditorRequest.status).toBe(403);

      const supportDebit = await request(support.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'debit',
        amountMinor: '100',
        reason: REASON,
      });
      expect(supportDebit.status).toBe(201);
      expect(supportDebit.body.viewerCanDecide).toBe(false);
      expect((await approve(support.token, supportDebit.body.id)).status).toBe(403);
      expect((await reject(support.token, supportDebit.body.id)).status).toBe(403);
      expect((await cancel(support.token, supportDebit.body.id)).status).toBe(200);
    });
  });

  describe('balance adjustment', () => {
    it('requires a second admin, then posts a compensating entry and corrects the balance', async () => {
      const customer = await h.customerLogin();
      const { cardId } = await h.issueCard({ amountMinor: 10_000_000n, ownerId: customer.userId });
      expect((await deduct(cardId, '4000000')).status).toBe(200);

      const created = await request(requester.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'credit',
        amountMinor: '1000000',
        reason: REASON,
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        status: 'pending',
        actionType: 'balance_adjustment',
        cardId,
        amountMinor: '1000000',
        deltaMinor: '1000000',
        before: { balanceMinor: '6000000', status: 'partially_used' },
        after: { balanceMinor: '7000000', status: 'partially_used' },
        requestedBy: { id: requester.userId },
        viewerCanDecide: false,
        viewerCanCancel: true,
      });
      expect(created.body.ledgerPreview).toEqual([
        { accountCode: 'CARD_BALANCE_ADJUSTMENTS:SYP', direction: 'debit', amountMinor: '1000000' },
        { accountCode: `GIFT_CARD_LIABILITY:${h.seed.merchantId}:SYP`, direction: 'credit', amountMinor: '1000000' },
      ]);
      expect((await cardRow(cardId)).balanceMinor).toBe(6_000_000n);

      const self = await approve(requester.token, created.body.id);
      expectError(self, 403, 'SELF_APPROVAL_FORBIDDEN');
      expect((await cardRow(cardId)).balanceMinor).toBe(6_000_000n);

      const asApprover = await h.api('GET', `/admin/approvals/${created.body.id}`, { token: approver.token });
      expect(asApprover.body.viewerCanDecide).toBe(true);

      const approved = await approve(approver.token, created.body.id, idemKey('approve'), { note: 'Receipt checked' });
      expect(approved.status).toBe(200);
      expect(approved.body).toMatchObject({
        status: 'approved',
        decidedBy: { id: approver.userId },
        decisionReason: 'Receipt checked',
        viewerCanDecide: false,
      });
      const txId = approved.body.executedLedgerTxId as string;
      expect(txId).toBeTruthy();

      const card = await cardRow(cardId);
      expect(card.balanceMinor).toBe(7_000_000n);
      expect(card.status).toBe('partially_used');

      const [tx] = await h.db.db.select().from(ledgerTransactions).where(eq(ledgerTransactions.id, txId));
      expect(tx).toMatchObject({ txType: 'card_balance_adjust', referenceType: 'gift_card', referenceId: cardId });
      expect(tx?.createdByActorId).toBe(approver.userId);
      expect(await ledgerLines(txId)).toEqual([
        { code: 'CARD_BALANCE_ADJUSTMENTS:SYP', direction: 'debit', amount: 1_000_000n },
        { code: `GIFT_CARD_LIABILITY:${h.seed.merchantId}:SYP`, direction: 'credit', amount: 1_000_000n },
      ]);

      const [correction] = await h.db.db
        .select()
        .from(cardBalanceCorrections)
        .where(eq(cardBalanceCorrections.approvalRequestId, created.body.id));
      expect(correction).toMatchObject({
        kind: 'balance_adjustment',
        deltaMinor: 1_000_000n,
        balanceBeforeMinor: 6_000_000n,
        balanceAfterMinor: 7_000_000n,
        requestedByAdminId: requester.userId,
        approvedByAdminId: approver.userId,
        ledgerTransactionId: txId,
        reason: REASON,
      });

      const audits = await h.db.db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.targetId, created.body.id))
        .orderBy(auditLogs.createdAt);
      expect(audits.map((a) => `${a.action}:${a.outcome}:${a.actorId}`)).toEqual([
        `admin.approval.request:success:${requester.userId}`,
        `admin.approval.approve:denied:${requester.userId}`,
        `admin.approval.approve:success:${approver.userId}`,
      ]);

      const events = await h.db.db
        .select()
        .from(outboxEvents)
        .where(and(eq(outboxEvents.aggregateId, cardId), eq(outboxEvents.eventType, 'CARD_BALANCE_CORRECTED')));
      expect(events).toHaveLength(1);

      const detail = await h.api('GET', `/cards/${cardId}`, { token: customer.token });
      expect(detail.body.balanceMinor).toBe('7000000');
      expect(detail.body.history.map((i: { type: string }) => i.type)).toEqual(['issued', 'deduction', 'adjustment']);

      await expectLedgerOk();
    });

    it('debits a balance, refuses debits beyond the balance and credits beyond face value', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 5_000_000n });
      expect((await deduct(cardId, '1000000')).status).toBe(200);

      const tooMuchCredit = await request(requester.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'credit',
        amountMinor: '1000001',
        reason: REASON,
      });
      expectError(tooMuchCredit, 409, 'EXCEEDS_FACE_VALUE');
      const tooMuchDebit = await request(requester.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'debit',
        amountMinor: '4000001',
        reason: REASON,
      });
      expectError(tooMuchDebit, 409, 'INSUFFICIENT_BALANCE');
      const shortReason = await request(requester.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'debit',
        amountMinor: '100',
        reason: 'oops',
      });
      expect(shortReason.status).toBe(400);

      const debit = await request(requester.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'debit',
        amountMinor: '4000000',
        reason: REASON,
      });
      expect(debit.status).toBe(201);
      expect(debit.body.after).toEqual({ balanceMinor: '0', status: 'fully_used' });
      const approved = await approve(approver.token, debit.body.id);
      expect(approved.status).toBe(200);
      expect(await ledgerLines(approved.body.executedLedgerTxId)).toEqual([
        { code: `GIFT_CARD_LIABILITY:${h.seed.merchantId}:SYP`, direction: 'debit', amount: 4_000_000n },
        { code: 'CARD_BALANCE_ADJUSTMENTS:SYP', direction: 'credit', amount: 4_000_000n },
      ]);
      const card = await cardRow(cardId);
      expect(card.balanceMinor).toBe(0n);
      expect(card.status).toBe('fully_used');
      await expectLedgerOk();
    });

    it('allows one pending request per target, rejection by a second admin and cancellation by the requester', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 5_000_000n });
      const body = { type: 'balance_adjustment', cardId, direction: 'debit', amountMinor: '500000', reason: REASON };
      const first = await request(requester.token, body);
      expect(first.status).toBe(201);
      expectError(await request(approver.token, body), 409, 'DUPLICATE_PENDING_REQUEST');

      expectError(await reject(requester.token, first.body.id), 403, 'SELF_DECISION_FORBIDDEN');
      expectError(await cancel(approver.token, first.body.id), 403, 'NOT_REQUESTER');
      const shortReject = await h.api('POST', `/admin/approvals/${first.body.id}/reject`, {
        token: approver.token,
        body: { reason: 'no' },
      });
      expect(shortReject.status).toBe(400);
      const rejected = await reject(approver.token, first.body.id);
      expect(rejected.status).toBe(200);
      expect(rejected.body).toMatchObject({
        status: 'rejected',
        decidedBy: { id: approver.userId },
        executedLedgerTxId: null,
      });
      expectError(await approve(approver.token, first.body.id), 409, 'APPROVAL_NOT_PENDING');
      expectError(await reject(approver.token, first.body.id), 409, 'APPROVAL_NOT_PENDING');

      const second = await request(requester.token, body);
      expect(second.status).toBe(201);
      const cancelled = await cancel(requester.token, second.body.id);
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.status).toBe('cancelled');
      expect((await cardRow(cardId)).balanceMinor).toBe(5_000_000n);

      const pending = await h.api('GET', `/admin/approvals?status=all&cardId=${cardId}`, { token: approver.token });
      expect(pending.body.items.map((i: { status: string }) => i.status)).toEqual(['cancelled', 'rejected']);
    });

    it('refuses to execute a request whose card changed after it was raised', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 5_000_000n });
      const created = await request(requester.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'debit',
        amountMinor: '1000000',
        reason: REASON,
      });
      expect(created.status).toBe(201);
      expect((await deduct(cardId, '500000')).status).toBe(200);
      expectError(await approve(approver.token, created.body.id), 409, 'STALE_APPROVAL_REQUEST');
      const [row] = await h.db.db.select().from(approvalRequests).where(eq(approvalRequests.id, created.body.id));
      expect(row?.status).toBe('pending');
      expect((await cardRow(cardId)).balanceMinor).toBe(4_500_000n);
    });
  });

  describe('idempotency and races', () => {
    it('replays an approve with the same key and refuses a reused key with a different payload', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 5_000_000n });
      const created = await request(requester.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'debit',
        amountMinor: '250000',
        reason: REASON,
      });
      const key = idemKey('approve');
      const first = await approve(approver.token, created.body.id, key);
      const replay = await approve(approver.token, created.body.id, key);
      expect(first.status).toBe(200);
      expect(replay.status).toBe(200);
      expect(replay.body).toEqual(first.body);
      expect((await approve(approver.token, created.body.id, key, { note: 'different' })).status).toBe(422);
      const missingKey = await h.api('POST', `/admin/approvals/${created.body.id}/approve`, {
        token: approver.token,
        body: {},
      });
      expect(missingKey.status).toBe(400);

      const txs = await h.db.db
        .select()
        .from(ledgerTransactions)
        .where(and(eq(ledgerTransactions.referenceId, cardId), eq(ledgerTransactions.txType, 'card_balance_adjust')));
      expect(txs).toHaveLength(1);
      expect((await cardRow(cardId)).balanceMinor).toBe(4_750_000n);
    });

    it('executes exactly once when two admins race to approve the same request', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 5_000_000n });
      const created = await request(requester.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'debit',
        amountMinor: '1000000',
        reason: REASON,
      });
      const secondApprover = await h.adminToken('company_super_admin');
      const attempts = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          approve(i % 2 === 0 ? approver.token : secondApprover.token, created.body.id),
        ),
      );
      const ok = attempts.filter((r) => r.status === 200);
      expect(ok).toHaveLength(1);
      for (const failed of attempts.filter((r) => r.status !== 200)) {
        expectError(failed, 409, 'APPROVAL_NOT_PENDING');
      }

      const corrections = await h.db.db
        .select()
        .from(cardBalanceCorrections)
        .where(eq(cardBalanceCorrections.giftCardId, cardId));
      expect(corrections).toHaveLength(1);
      const txs = await h.db.db
        .select()
        .from(ledgerTransactions)
        .where(and(eq(ledgerTransactions.referenceId, cardId), eq(ledgerTransactions.txType, 'card_balance_adjust')));
      expect(txs).toHaveLength(1);
      expect((await cardRow(cardId)).balanceMinor).toBe(4_000_000n);
      await expectLedgerOk();
    });

    it('creates a single request when the same create is retried concurrently', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 5_000_000n });
      const key = idemKey('req');
      const body = { type: 'balance_adjustment', cardId, direction: 'debit', amountMinor: '100', reason: REASON };
      const results = await Promise.all(Array.from({ length: 5 }, () => request(requester.token, body, key)));
      expect(results.every((r) => r.status === 201)).toBe(true);
      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    });
  });

  describe('database guarantees', () => {
    it('rejects self-approval and edits to decided requests at the database level', async () => {
      const { cardId } = await h.issueCard({ amountMinor: 5_000_000n });
      const created = await request(requester.token, {
        type: 'balance_adjustment',
        cardId,
        direction: 'debit',
        amountMinor: '100',
        reason: REASON,
      });
      const id = created.body.id as string;
      const pgCode = async (statement: Promise<unknown>) => {
        try {
          await statement;
          return 'ok';
        } catch (error) {
          let current: unknown = error;
          while (current && typeof current === 'object' && !('code' in current && typeof (current as { code: unknown }).code === 'string')) {
            current = (current as { cause?: unknown }).cause;
          }
          return (current as { code?: string } | undefined)?.code ?? 'unknown';
        }
      };

      expect(
        await pgCode(
          h.db.db.execute(sql`
            UPDATE approval_requests
               SET status = 'approved', approved_by_admin_id = requested_by_admin_id,
                   decided_by_admin_id = requested_by_admin_id, decided_at = now()
             WHERE id = ${id}`),
        ),
      ).toBe('23514');

      expect(
        await pgCode(
          h.db.db.execute(sql`
            UPDATE approval_requests
               SET status = 'rejected', decided_by_admin_id = requested_by_admin_id,
                   decided_at = now(), decision_reason = 'self reject'
             WHERE id = ${id}`),
        ),
      ).toBe('23514');

      expect(await pgCode(h.db.db.execute(sql`DELETE FROM approval_requests WHERE id = ${id}`))).not.toBe('ok');

      expect((await approve(approver.token, id)).status).toBe(200);
      expect(
        await pgCode(h.db.db.execute(sql`UPDATE approval_requests SET reason = 'rewritten history' WHERE id = ${id}`)),
      ).not.toBe('ok');
      expect(
        await pgCode(h.db.db.execute(sql`UPDATE card_balance_corrections SET delta_minor = -1 WHERE approval_request_id = ${id}`)),
      ).not.toBe('ok');
      expect(
        await pgCode(h.db.db.execute(sql`UPDATE gift_cards SET status = 'voided' WHERE id = ${cardId}`)),
      ).toBe('23514');
    });
  });

  describe('merchant deduction reversal', () => {
    it('restores the balance against the merchant payable, once', async () => {
      const customer = await h.customerLogin();
      const { cardId } = await h.issueCard({ amountMinor: 5_000_000n, ownerId: customer.userId });
      const spent = await deduct(cardId, '3000000');
      expect(spent.status).toBe(200);
      const deductionId = spent.body.deductionId as string;
      const [deductTx] = await h.db.db
        .select()
        .from(ledgerTransactions)
        .where(and(eq(ledgerTransactions.referenceId, cardId), eq(ledgerTransactions.txType, 'card_deduct')));

      const created = await request(requester.token, { type: 'deduction_reversal', deductionId, reason: REASON });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        targetType: 'card_deduction',
        targetId: deductionId,
        cardId,
        deltaMinor: '3000000',
        sourceReference: spent.body.receiptNumber,
        before: { balanceMinor: '2000000', status: 'partially_used' },
        after: { balanceMinor: '5000000', status: 'active' },
      });
      const approved = await approve(approver.token, created.body.id);
      expect(approved.status).toBe(200);

      const [tx] = await h.db.db
        .select()
        .from(ledgerTransactions)
        .where(eq(ledgerTransactions.id, approved.body.executedLedgerTxId));
      expect(tx?.txType).toBe('card_deduct_reversal');
      expect(tx?.reversalOfTxId).toBe(deductTx?.id);
      expect(await ledgerLines(tx!.id)).toEqual([
        { code: `MERCHANT_SETTLEMENT_PAYABLE:${h.seed.merchantId}:SYP`, direction: 'debit', amount: 3_000_000n },
        { code: `GIFT_CARD_LIABILITY:${h.seed.merchantId}:SYP`, direction: 'credit', amount: 3_000_000n },
      ]);
      const card = await cardRow(cardId);
      expect(card.balanceMinor).toBe(5_000_000n);
      expect(card.status).toBe('active');

      expectError(
        await request(requester.token, { type: 'deduction_reversal', deductionId, reason: REASON }),
        409,
        'DEDUCTION_ALREADY_REVERSED',
      );

      const detail = await h.api('GET', `/admin/cards/${cardId}`, { token: approver.token });
      expect(detail.status).toBe(200);
      expect(detail.body.deductions[0]).toMatchObject({ deductionId, reversed: true });
      expect(detail.body.corrections[0]).toMatchObject({ kind: 'deduction_reversal', deltaMinor: '3000000' });
      expect(detail.body.ledger.map((l: { txType: string }) => l.txType)).toContain('card_deduct_reversal');

      const history = await h.api('GET', `/cards/${cardId}`, { token: customer.token });
      expect(history.body.history.map((i: { type: string }) => i.type)).toEqual(['issued', 'deduction', 'adjustment']);
      await expectLedgerOk();
    });
  });

  describe('partner Redeem void', () => {
    it('voids an unspent card, returns the cash-held balance and blocks the card at the merchant', async () => {
      const { cardId, paymentCodeId, customer } = await partnerRedeemedCard('3000000');
      const created = await request(requester.token, { type: 'redeem_void', paymentCodeId, reason: REASON });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        targetType: 'partner_payment_code',
        targetId: paymentCodeId,
        cardId,
        deltaMinor: '-3000000',
        before: { balanceMinor: '3000000', status: 'active' },
        after: { balanceMinor: '0', status: 'voided' },
      });

      const approved = await approve(approver.token, created.body.id);
      expect(approved.status).toBe(200);
      const [tx] = await h.db.db
        .select()
        .from(ledgerTransactions)
        .where(eq(ledgerTransactions.id, approved.body.executedLedgerTxId));
      const [issueTx] = await h.db.db
        .select()
        .from(ledgerTransactions)
        .where(and(eq(ledgerTransactions.referenceId, cardId), eq(ledgerTransactions.txType, 'card_issue')));
      expect(tx?.txType).toBe('card_redeem_void');
      expect(tx?.reversalOfTxId).toBe(issueTx?.id);
      expect(await ledgerLines(tx!.id)).toEqual([
        { code: `GIFT_CARD_LIABILITY:${h.seed.merchantId}:SYP`, direction: 'debit', amount: 3_000_000n },
        { code: `PARTNER_CASH_HELD:${h.seed.partnerId}:SYP`, direction: 'credit', amount: 3_000_000n },
      ]);

      const card = await cardRow(cardId);
      expect(card.status).toBe('voided');
      expect(card.balanceMinor).toBe(0n);

      const mine = await h.api('GET', `/cards/${cardId}`, { token: customer.token });
      expect(mine.body.status).toBe('voided');
      expect(mine.body.balanceMinor).toBe('0');

      expectError(await deduct(cardId, '100'), 409, 'CARD_BLOCKED');
      expectError(
        await request(requester.token, { type: 'redeem_void', paymentCodeId, reason: REASON }),
        409,
        'REDEEM_ALREADY_VOIDED',
      );
      expectError(
        await request(requester.token, {
          type: 'balance_adjustment',
          cardId,
          direction: 'credit',
          amountMinor: '100',
          reason: REASON,
        }),
        409,
        'CARD_VOIDED',
      );

      const detail = await h.api('GET', `/admin/cards/${cardId}`, { token: requester.token });
      expect(detail.body.redeem).toMatchObject({ paymentCodeId, voided: true });
      await expectLedgerOk();
    });

    it('refuses to void a Redeem once the card has been spent', async () => {
      const { cardId, paymentCodeId } = await partnerRedeemedCard('3000000');
      expect((await deduct(cardId, '100000')).status).toBe(200);
      expectError(
        await request(requester.token, { type: 'redeem_void', paymentCodeId, reason: REASON }),
        409,
        'CARD_NOT_UNSPENT',
      );
    });

    it('refuses to void a payment code that was never redeemed', async () => {
      const customer = await h.customerLogin();
      const created = await h.api('POST', '/orders', {
        token: customer.token,
        body: { productId: h.seed.productIds[0], amountMinor: '2000000' },
        headers: { 'idempotency-key': idemKey('order') },
      });
      const withCode = await h.api('POST', `/orders/${created.body.id}/pay/partner-cash`, {
        token: customer.token,
        headers: { 'idempotency-key': idemKey('cash') },
      });
      expectError(
        await request(requester.token, { type: 'redeem_void', paymentCodeId: withCode.body.paymentCode.id, reason: REASON }),
        409,
        'NOT_A_PARTNER_REDEEM',
      );
    });
  });

  describe('read-only views', () => {
    it('serves overview, customers, cards, orders and audit log without exposing codes or contacts', async () => {
      const customer = await h.customerLogin();
      const { cardId, code } = await h.issueCard({ ownerId: customer.userId });

      const overview = await h.api('GET', '/admin/overview', { token: requester.token });
      expect(overview.status).toBe(200);
      expect(overview.body.cardsIssued).toBeGreaterThan(0);
      expect(overview.body.ledger.ok).toBe(true);
      expect(overview.body.outstandingLiability[0].currencyCode).toBe('SYP');

      const search = await h.api('POST', '/admin/cards/search', {
        token: requester.token,
        body: { code: code.toLowerCase() },
      });
      expect(search.status).toBe(200);
      expect(search.body.items).toHaveLength(1);
      expect(search.body.items[0].id).toBe(cardId);
      expect(search.body.items[0].maskedCode).toMatch(/^\*{4}-\*{4}-\*{4}-[A-Z2-9]{4}$/);
      expect(JSON.stringify(search.body)).not.toContain(code);
      const miss = await h.api('POST', '/admin/cards/search', {
        token: requester.token,
        body: { code: 'AAAA-BBBB-CCCC-DDDD' },
      });
      expect(miss.body.items).toEqual([]);

      const customers = await h.api('GET', '/admin/customers', { token: requester.token });
      expect(customers.status).toBe(200);
      const listed = customers.body.items.find((c: { id: string }) => c.id === customer.userId);
      expect(listed.maskedPhone).toContain('****');
      expect(JSON.stringify(customers.body)).not.toContain(customer.phone);

      const cards = await h.api('GET', `/admin/cards?ownerId=${customer.userId}`, { token: requester.token });
      expect(cards.body.items.map((c: { id: string }) => c.id)).toEqual([cardId]);
      const detail = await h.api('GET', `/admin/cards/${cardId}`, { token: requester.token });
      expect(JSON.stringify(detail.body)).not.toContain(code);
      expect(detail.body.ledger.length).toBeGreaterThan(0);

      const support = await h.adminToken('company_support');
      const supportDetail = await h.api('GET', `/admin/cards/${cardId}`, { token: support.token });
      expect(supportDetail.status).toBe(200);
      expect(supportDetail.body.ledger).toEqual([]);

      const orders = await h.api('GET', `/admin/orders?customerId=${customer.userId}`, { token: requester.token });
      expect(orders.body.items).toHaveLength(1);
      expect((await h.api('GET', '/admin/orders?status=bogus', { token: requester.token })).status).toBe(400);

      const audit = await h.api('GET', '/admin/audit-logs?action=admin.card&limit=20', { token: requester.token });
      expect(audit.status).toBe(200);
      expect(audit.body.items.some((a: { action: string }) => a.action === 'admin.card.search')).toBe(true);
      expect(JSON.stringify(audit.body)).not.toContain(code);

      const pending = await h.api('GET', '/admin/approvals', { token: requester.token });
      expect(pending.status).toBe(200);
      expect(pending.body.items.every((i: { status: string }) => i.status === 'pending')).toBe(true);
    });

    it('keeps the ledger balanced after every scenario', async () => {
      await expectLedgerOk();
    });
  });
});
