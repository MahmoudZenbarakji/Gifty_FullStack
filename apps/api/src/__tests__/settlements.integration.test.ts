import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cardDeductions,
  checkLedgerInvariants,
  ledgerAccounts,
  ledgerEntries,
  ledgerTransactions,
  merchants,
  outboxEvents,
  partners,
  settlementItems,
  settlements,
} from '@gifty/db';
import { damascusDateOf } from '@gifty/domain';
import { idemKey, startHarness, type ApiResponse, type Harness } from './harness';

const REASON = 'Weekly cash settlement for the shops';
const VOID_REASON = 'Customer complaint #4411: cashier keyed the wrong amount';

describe.skipIf(!process.env.DATABASE_URL)('Phase 7 settlements, reports and Redeem void state', () => {
  let h: Harness;
  let requester: { token: string; userId: string };
  let approver: { token: string; userId: string };
  const today = damascusDateOf(new Date());

  beforeAll(async () => {
    h = await startHarness();
    requester = await h.adminToken('company_operations');
    approver = await h.adminToken('company_finance');
  });

  afterAll(async () => {
    await h?.stop();
  });

  const expectError = (res: ApiResponse, status: number, code: string) => {
    expect({ status: res.status, code: res.body?.code }).toEqual({ status, code });
  };
  const expectLedgerOk = async () => {
    const result = await checkLedgerInvariants(h.db.db);
    expect(result.findings).toEqual([]);
    expect(result.ok).toBe(true);
  };

  const propose = (token: string, body: Record<string, unknown>, key = idemKey('propose')) =>
    h.api('POST', '/admin/settlements', { token, body: { from: today, to: today, reason: REASON, ...body }, headers: { 'idempotency-key': key } });
  const approve = (token: string, id: string, key = idemKey('approve')) =>
    h.api('POST', `/admin/settlements/${id}/approve`, { token, body: {}, headers: { 'idempotency-key': key } });
  const markSettled = (token: string, id: string, paymentReference = 'BANK-REF-0001', key = idemKey('settle')) =>
    h.api('POST', `/admin/settlements/${id}/mark-settled`, { token, body: { paymentReference }, headers: { 'idempotency-key': key } });
  const rejectSettlement = (token: string, id: string, reason = 'Totals do not match the cash count') =>
    h.api('POST', `/admin/settlements/${id}/reject`, { token, body: { reason } });
  const cancelSettlement = (token: string, id: string) => h.api('POST', `/admin/settlements/${id}/cancel`, { token, body: {} });
  const requestCorrection = (token: string, body: Record<string, unknown>) =>
    h.api('POST', '/admin/approvals', { token, body, headers: { 'idempotency-key': idemKey('corr') } });
  const approveCorrection = (token: string, id: string) =>
    h.api('POST', `/admin/approvals/${id}/approve`, { token, body: {}, headers: { 'idempotency-key': idemKey('corr-ok') } });

  async function newPartner(commissionBps = 0) {
    const partner = await h.createPartner({ dailyLimitMinor: 1_000_000_000n, totalLimitMinor: 1_000_000_000n });
    if (commissionBps > 0) await h.db.db.update(partners).set({ commissionBps }).where(eq(partners.id, partner.partnerId));
    const cashier = await h.staffToken({ partnerId: partner.partnerId, shopId: partner.shopId });
    return { ...partner, cashier };
  }

  async function redeemAt(cashier: string, amountMinor: string) {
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
      token: cashier,
      headers: { 'idempotency-key': idemKey('redeem') },
    });
    expect(redeemed.status).toBe(200);
    return {
      customer,
      orderId: created.body.id as string,
      paymentCodeId: withCode.body.paymentCode.id as string,
      cardId: redeemed.body.cardId as string,
      paymentCode: withCode.body.paymentCode.code as string,
    };
  }

  async function newMerchant(commissionBps = 0) {
    const merchant = await h.createMerchant();
    if (commissionBps > 0) await h.db.db.update(merchants).set({ commissionBps }).where(eq(merchants.id, merchant.merchantId));
    const cashier = await h.merchantToken({ merchantId: merchant.merchantId, branchId: merchant.branchId });
    return { ...merchant, cashier };
  }

  async function deductAt(merchant: Awaited<ReturnType<typeof newMerchant>>, amountMinor: string) {
    const { cardId } = await h.issueCard({ merchantId: merchant.merchantId, productId: merchant.productId, amountMinor: 50_000_000n });
    const res = await h.api('POST', `/merchant/cards/${cardId}/deduct`, {
      token: merchant.cashier,
      body: { amountMinor },
      headers: { 'idempotency-key': idemKey('deduct') },
    });
    expect(res.status).toBe(200);
    const [row] = await h.db.db
      .select()
      .from(cardDeductions)
      .where(and(eq(cardDeductions.giftCardId, cardId), eq(cardDeductions.merchantId, merchant.merchantId)));
    if (!row) throw new Error('deduction missing');
    return { cardId, deductionId: row.id };
  }

  const ledgerLines = async (txId: string) =>
    h.db.db
      .select({ code: ledgerAccounts.code, direction: ledgerEntries.direction, amount: ledgerEntries.amountMinor })
      .from(ledgerEntries)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
      .where(eq(ledgerEntries.transactionId, txId))
      .orderBy(ledgerAccounts.code);

  describe('partner cash settlement', () => {
    it('reports redeem volume, then settles it through propose, approve and mark-settled', async () => {
      const partner = await newPartner(200);
      const admin = await h.partnerLogin;
      void admin;
      await redeemAt(partner.cashier, '3000000');
      await redeemAt(partner.cashier, '2000000');
      await redeemAt(partner.cashier, '5000000');

      const adminOfPartner = await h.createPartnerStaff({ partnerId: partner.partnerId, shopId: null, role: 'partner_admin' });
      const login = await h.partnerLogin(adminOfPartner.email, adminOfPartner.password, adminOfPartner.totpSecret);
      const partnerAdmin = login.body.token as string;

      const report = await h.api('GET', `/partner/reports/summary?from=${today}&to=${today}`, { token: partnerAdmin });
      expect(report.status).toBe(200);
      expect(report.body.totals).toMatchObject({
        redeemCount: 3,
        redeemVolumeMinor: '10000000',
        voidedCount: 0,
        netVolumeMinor: '10000000',
        commission: { commissionBps: 200, commissionMinor: '200000', netMinor: '9800000' },
        progress: { unsettledCount: 3, unsettledMinor: '10000000', pendingCount: 0, settledCount: 0 },
      });
      expect(report.body.byShop).toHaveLength(1);

      const preview = await h.api(
        'GET',
        `/admin/settlements/preview?kind=partner_cash&subjectId=${partner.partnerId}&from=${today}&to=${today}`,
        { token: requester.token },
      );
      expect(preview.status).toBe(200);
      expect(preview.body).toMatchObject({ itemCount: 3, grossMinor: '10000000', commissionMinor: '200000', netMinor: '9800000' });
      expect(preview.body.approvalLedgerLines).toHaveLength(3);

      const key = idemKey('propose');
      const proposed = await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId }, key);
      expect(proposed.status).toBe(200);
      expect(proposed.body).toMatchObject({
        status: 'proposed',
        itemCount: 3,
        grossMinor: '10000000',
        netMinor: '9800000',
        viewerCanCancel: true,
        viewerCanDecide: false,
      });
      expect(proposed.body.settlementNumber).toMatch(/^ST-\d+/);
      const replay = await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId }, key);
      expect(replay.body.id).toBe(proposed.body.id);

      // nothing left to settle while the first proposal holds the items
      expectError(
        await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId }),
        422,
        'NOTHING_TO_SETTLE',
      );

      expectError(await approve(requester.token, proposed.body.id), 403, 'SELF_APPROVAL_FORBIDDEN');
      expectError(await rejectSettlement(requester.token, proposed.body.id), 403, 'SELF_DECISION_FORBIDDEN');
      expectError(await markSettled(approver.token, proposed.body.id), 409, 'SETTLEMENT_NOT_APPROVED');

      const pendingReport = await h.api('GET', `/partner/reports/summary?from=${today}&to=${today}`, { token: partnerAdmin });
      expect(pendingReport.body.totals.progress).toMatchObject({ unsettledCount: 0, pendingCount: 3, pendingMinor: '10000000' });
      expect((await h.api('GET', '/partner/settlements', { token: partnerAdmin })).body.items).toEqual([]);

      const approveKey = idemKey('approve');
      const approved = await approve(approver.token, proposed.body.id, approveKey);
      expect(approved.status).toBe(200);
      expect(approved.body).toMatchObject({ status: 'approved', viewerCanMarkSettled: true });
      const again = await approve(approver.token, proposed.body.id, approveKey);
      expect(again.body.approvalLedgerTxId).toBe(approved.body.approvalLedgerTxId);
      expectError(await approve(approver.token, proposed.body.id), 409, 'SETTLEMENT_NOT_PROPOSED');

      expect(await ledgerLines(approved.body.approvalLedgerTxId)).toEqual([
        { code: `PARTNER_CASH_HELD:${partner.partnerId}:SYP`, direction: 'credit', amount: 10_000_000n },
        { code: `PARTNER_COMMISSION_EXPENSE:${partner.partnerId}:SYP`, direction: 'debit', amount: 200_000n },
        { code: `PARTNER_REMITTANCE_DUE:${partner.partnerId}:SYP`, direction: 'debit', amount: 9_800_000n },
      ]);
      await expectLedgerOk();

      const settled = await markSettled(approver.token, proposed.body.id, 'BANK-REF-0001');
      expect(settled.status).toBe(200);
      expect(settled.body).toMatchObject({ status: 'settled', paymentReference: 'BANK-REF-0001' });
      expect(await ledgerLines(settled.body.settlementLedgerTxId)).toEqual([
        { code: 'COMPANY_CASH:SYP', direction: 'debit', amount: 9_800_000n },
        { code: `PARTNER_REMITTANCE_DUE:${partner.partnerId}:SYP`, direction: 'credit', amount: 9_800_000n },
      ]);
      expectError(await markSettled(approver.token, proposed.body.id, 'OTHER'), 409, 'SETTLEMENT_NOT_APPROVED');

      const final = await h.api('GET', `/partner/reports/summary?from=${today}&to=${today}`, { token: partnerAdmin });
      expect(final.body.totals.progress).toMatchObject({ unsettledCount: 0, pendingCount: 0, settledCount: 3, settledMinor: '10000000' });
      const tenantList = await h.api('GET', '/partner/settlements', { token: partnerAdmin });
      expect(tenantList.body.items).toHaveLength(1);
      expect(tenantList.body.items[0]).toMatchObject({ status: 'settled', netMinor: '9800000' });

      const events = await h.db.db
        .select({ type: outboxEvents.eventType })
        .from(outboxEvents)
        .where(eq(outboxEvents.aggregateId, proposed.body.id));
      expect(events.map((e) => e.type).sort()).toEqual(['SETTLEMENT_APPROVED', 'SETTLEMENT_SETTLED']);

      await expectLedgerOk();
    });

    it('never double-posts under concurrent approvals and concurrent proposals', async () => {
      const partner = await newPartner();
      await redeemAt(partner.cashier, '4000000');
      await redeemAt(partner.cashier, '1000000');

      const proposals = await Promise.all(
        Array.from({ length: 4 }, () => propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId })),
      );
      const ok = proposals.filter((r) => r.status === 200);
      expect(ok).toHaveLength(1);
      expect(proposals.filter((r) => r.status !== 200).every((r) => r.status === 409 || r.status === 422)).toBe(true);
      const id = ok[0]!.body.id as string;

      const approvals = await Promise.all(Array.from({ length: 5 }, () => approve(approver.token, id)));
      expect(approvals.filter((r) => r.status === 200)).toHaveLength(1);
      expect(approvals.filter((r) => r.status !== 200).every((r) => r.status === 409)).toBe(true);

      const txs = await h.db.db
        .select()
        .from(ledgerTransactions)
        .where(and(eq(ledgerTransactions.referenceId, id), eq(ledgerTransactions.txType, 'partner_settlement_approve')));
      expect(txs).toHaveLength(1);

      const settles = await Promise.all(Array.from({ length: 4 }, () => markSettled(approver.token, id)));
      expect(settles.filter((r) => r.status === 200)).toHaveLength(1);
      const settleTxs = await h.db.db
        .select()
        .from(ledgerTransactions)
        .where(and(eq(ledgerTransactions.referenceId, id), eq(ledgerTransactions.txType, 'partner_settlement_receive')));
      expect(settleTxs).toHaveLength(1);
      await expectLedgerOk();
    });

    it('releases the items when a proposal is rejected or cancelled, so they can be proposed again', async () => {
      const partner = await newPartner();
      await redeemAt(partner.cashier, '2500000');

      const first = await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId });
      expect(first.status).toBe(200);
      expectError(await cancelSettlement(approver.token, first.body.id), 403, 'NOT_REQUESTER');
      const rejected = await rejectSettlement(approver.token, first.body.id);
      expect(rejected.status).toBe(200);
      expect(rejected.body.status).toBe('rejected');
      expectError(await approve(approver.token, first.body.id), 409, 'SETTLEMENT_NOT_PROPOSED');

      const second = await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId });
      expect(second.status).toBe(200);
      const cancelled = await cancelSettlement(requester.token, second.body.id);
      expect(cancelled.body.status).toBe('cancelled');

      const third = await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId });
      expect(third.status).toBe(200);
      const active = await h.db.db.select().from(settlementItems).where(eq(settlementItems.active, true));
      expect(active.filter((item) => item.settlementId === third.body.id)).toHaveLength(1);
      const released = await h.db.db.select().from(settlementItems).where(eq(settlementItems.settlementId, first.body.id));
      expect(released.every((item) => !item.active)).toBe(true);
      await expectLedgerOk();
    });

    it('enforces roles: only the right permissions can propose, decide and mark settled', async () => {
      const partner = await newPartner();
      await redeemAt(partner.cashier, '1500000');
      const auditor = await h.adminToken('company_auditor');
      const support = await h.adminToken('company_support');
      const ops = await h.adminToken('company_operations');

      expect((await h.api('GET', '/admin/settlements', { token: auditor.token })).status).toBe(200);
      expect((await h.api('GET', '/admin/settlements', { token: support.token })).status).toBe(403);
      expect((await propose(auditor.token, { kind: 'partner_cash', subjectId: partner.partnerId })).status).toBe(403);

      const proposed = await propose(ops.token, { kind: 'partner_cash', subjectId: partner.partnerId });
      expect(proposed.status).toBe(200);
      expect((await approve(auditor.token, proposed.body.id)).status).toBe(403);
      expect((await approve(approver.token, proposed.body.id)).status).toBe(200);
      expect((await markSettled(ops.token, proposed.body.id)).status).toBe(403);
      expect((await markSettled(approver.token, proposed.body.id)).status).toBe(200);

      const noKey = await h.api('POST', '/admin/settlements', {
        token: ops.token,
        body: { kind: 'partner_cash', subjectId: partner.partnerId, from: today, to: today, reason: REASON },
      });
      expectError(noKey, 400, 'IDEMPOTENCY_KEY_REQUIRED');
    });

    it('rejects invalid periods and subjects', async () => {
      const partner = await newPartner();
      expectError(await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId, from: '2020-02-30' }), 400, 'INVALID_DATE');
      expectError(await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId, from: '2999-01-01', to: '2999-01-02' }), 400, 'RANGE_IN_FUTURE');
      const missing = await propose(requester.token, { kind: 'partner_cash', subjectId: '00000000-0000-4000-8000-000000000000' });
      expect(missing.status).toBe(404);
      expectError(await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId }), 422, 'NOTHING_TO_SETTLE');
    });
  });

  describe('Redeem void state', () => {
    it('marks the order and payment code voided, and the reports follow', async () => {
      const partner = await newPartner();
      const admin = await h.createPartnerStaff({ partnerId: partner.partnerId, shopId: null, role: 'partner_admin' });
      const partnerAdmin = (await h.partnerLogin(admin.email, admin.password, admin.totpSecret)).body.token as string;
      const kept = await redeemAt(partner.cashier, '2000000');
      const voided = await redeemAt(partner.cashier, '3000000');
      void kept;

      const request = await requestCorrection(requester.token, { type: 'redeem_void', paymentCodeId: voided.paymentCodeId, reason: VOID_REASON });
      expect(request.status).toBe(201);
      expect((await approveCorrection(approver.token, request.body.id)).status).toBe(200);

      const order = await h.api('GET', `/orders/${voided.orderId}`, { token: voided.customer.token });
      expect(order.body.status).toBe('voided');
      const adminOrders = await h.api('GET', '/admin/orders?status=voided', { token: requester.token });
      expect(adminOrders.status).toBe(200);
      expect(adminOrders.body.items.map((o: { id: string }) => o.id)).toContain(voided.orderId);

      const lookup = await h.api('POST', '/partner/payment-codes/lookup', { token: partner.cashier, body: { code: voided.paymentCode } });
      expect(lookup.status).toBe(200);
      expect(lookup.body.state).toBe('voided');

      const report = await h.api('GET', `/partner/reports/summary?from=${today}&to=${today}`, { token: partnerAdmin });
      expect(report.body.totals).toMatchObject({
        redeemCount: 2,
        redeemVolumeMinor: '5000000',
        voidedCount: 1,
        voidedVolumeMinor: '3000000',
        netCount: 1,
        netVolumeMinor: '2000000',
        progress: { unsettledCount: 1, unsettledMinor: '2000000' },
      });
      const rows = await h.api('GET', `/partner/reports/redemptions?from=${today}&to=${today}`, { token: partnerAdmin });
      expect(rows.body.rows.map((r: { status: string }) => r.status).sort()).toEqual(['paid', 'voided']);

      const preview = await h.api(
        'GET',
        `/admin/settlements/preview?kind=partner_cash&subjectId=${partner.partnerId}&from=${today}&to=${today}`,
        { token: requester.token },
      );
      expect(preview.body).toMatchObject({ itemCount: 1, grossMinor: '2000000' });
      await expectLedgerOk();
    });

    it('refuses to void or reverse an item that sits in a live settlement, and allows it after a release', async () => {
      const partner = await newPartner();
      const redeemed = await redeemAt(partner.cashier, '2000000');
      const proposed = await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId });
      expect(proposed.status).toBe(200);

      expectError(
        await requestCorrection(requester.token, { type: 'redeem_void', paymentCodeId: redeemed.paymentCodeId, reason: VOID_REASON }),
        409,
        'ITEM_IN_SETTLEMENT',
      );
      expect((await rejectSettlement(approver.token, proposed.body.id)).status).toBe(200);
      const allowed = await requestCorrection(requester.token, { type: 'redeem_void', paymentCodeId: redeemed.paymentCodeId, reason: VOID_REASON });
      expect(allowed.status).toBe(201);
      expect((await approveCorrection(approver.token, allowed.body.id)).status).toBe(200);

      const merchant = await newMerchant();
      const spent = await deductAt(merchant, '1000000');
      const merchantSettlement = await propose(requester.token, { kind: 'merchant_payout', subjectId: merchant.merchantId });
      expect(merchantSettlement.status).toBe(200);
      expectError(
        await requestCorrection(requester.token, { type: 'deduction_reversal', deductionId: spent.deductionId, reason: VOID_REASON }),
        409,
        'ITEM_IN_SETTLEMENT',
      );
      await expectLedgerOk();
    });

    it('serializes a Redeem void against a concurrent settlement so the ledger stays reconciled', async () => {
      for (let round = 0; round < 3; round += 1) {
        const partner = await newPartner();
        const redeemed = await redeemAt(partner.cashier, '2000000');
        const correction = await requestCorrection(requester.token, {
          type: 'redeem_void',
          paymentCodeId: redeemed.paymentCodeId,
          reason: VOID_REASON,
        });
        expect(correction.status).toBe(201);

        const [voidResult, proposeResult] = await Promise.all([
          approveCorrection(approver.token, correction.body.id),
          propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId }),
        ]);
        const voided = voidResult.status === 200;
        const proposedOk = proposeResult.status === 200;
        expect(voided && proposedOk).toBe(false);
        expect(voided || proposedOk).toBe(true);
        if (proposedOk) {
          expect(voidResult.status).toBe(409);
          expect(voidResult.body.code).toBe('ITEM_IN_SETTLEMENT');
          expect((await approve(approver.token, proposeResult.body.id)).status).toBe(200);
        } else {
          expect({ status: proposeResult.status, code: proposeResult.body.code }).toEqual({ status: 422, code: 'NOTHING_TO_SETTLE' });
        }
        await expectLedgerOk();
      }
    });
  });

  describe('merchant payout settlement', () => {
    it('reports spend at the merchant and settles it, honouring reversals and branch scope', async () => {
      const merchant = await newMerchant(500);
      const first = await deductAt(merchant, '4000000');
      await deductAt(merchant, '6000000');
      const reversed = await deductAt(merchant, '1000000');
      const request = await requestCorrection(requester.token, { type: 'deduction_reversal', deductionId: reversed.deductionId, reason: VOID_REASON });
      expect(request.status).toBe(201);
      expect((await approveCorrection(approver.token, request.body.id)).status).toBe(200);
      void first;

      const admin = await h.createMerchantStaff({ merchantId: merchant.merchantId, branchId: null, role: 'merchant_admin' });
      const merchantAdmin = (await h.merchantLogin(admin.email, admin.password, admin.totpSecret)).body.token as string;

      const report = await h.api('GET', `/merchant/reports/summary?from=${today}&to=${today}`, { token: merchantAdmin });
      expect(report.status).toBe(200);
      expect(report.body.totals).toMatchObject({
        receiptCount: 3,
        deductionVolumeMinor: '11000000',
        reversedCount: 1,
        reversedVolumeMinor: '1000000',
        netVolumeMinor: '10000000',
        commission: { commissionBps: 500, commissionMinor: '500000', netMinor: '9500000' },
      });
      expect(report.body.byBranch).toHaveLength(1);

      const cashierReport = await h.api('GET', `/merchant/reports/summary?from=${today}&to=${today}`, { token: merchant.cashier });
      expect(cashierReport.status).toBe(403);

      const manager = await h.createMerchantStaff({ merchantId: merchant.merchantId, branchId: merchant.branchId, role: 'merchant_branch_manager' });
      const managerToken = (await h.merchantLogin(manager.email, manager.password, manager.totpSecret)).body.token as string;
      const scoped = await h.api('GET', `/merchant/reports/summary?from=${today}&to=${today}&branchId=${'00000000-0000-4000-8000-000000000000'}`, { token: managerToken });
      expect(scoped.body.totals.receiptCount).toBe(3);

      const proposed = await propose(requester.token, { kind: 'merchant_payout', subjectId: merchant.merchantId });
      expect(proposed.status).toBe(200);
      expect(proposed.body).toMatchObject({ itemCount: 2, grossMinor: '10000000', commissionMinor: '500000', netMinor: '9500000' });
      const approved = await approve(approver.token, proposed.body.id);
      expect(approved.status).toBe(200);
      expect(await ledgerLines(approved.body.approvalLedgerTxId)).toEqual([
        { code: `MERCHANT_PAYOUT_DUE:${merchant.merchantId}:SYP`, direction: 'credit', amount: 9_500_000n },
        { code: `MERCHANT_SETTLEMENT_PAYABLE:${merchant.merchantId}:SYP`, direction: 'debit', amount: 10_000_000n },
        { code: `PLATFORM_COMMISSION_REVENUE:${merchant.merchantId}:SYP`, direction: 'credit', amount: 500_000n },
      ]);
      await expectLedgerOk();
      const settled = await markSettled(approver.token, proposed.body.id, 'WIRE-77');
      expect(settled.body.status).toBe('settled');
      expect(await ledgerLines(settled.body.settlementLedgerTxId)).toEqual([
        { code: 'COMPANY_CASH:SYP', direction: 'credit', amount: 9_500_000n },
        { code: `MERCHANT_PAYOUT_DUE:${merchant.merchantId}:SYP`, direction: 'debit', amount: 9_500_000n },
      ]);
      await expectLedgerOk();

      const after = await h.api('GET', `/merchant/reports/summary?from=${today}&to=${today}`, { token: merchantAdmin });
      expect(after.body.totals.progress).toMatchObject({ settledCount: 2, settledMinor: '10000000', unsettledCount: 0 });
      const list = await h.api('GET', '/merchant/settlements', { token: merchantAdmin });
      expect(list.body.items).toHaveLength(1);
    });
  });

  describe('reports and CSV', () => {
    it('serves admin report and CSV exports with audit rows and safe cells', async () => {
      const partner = await newPartner(100);
      await redeemAt(partner.cashier, '1000000');

      const report = await h.api('GET', `/admin/reports/settlements?from=${today}&to=${today}`, { token: requester.token });
      expect(report.status).toBe(200);
      const row = report.body.partners.find((p: { subjectId: string }) => p.subjectId === partner.partnerId);
      expect(row).toMatchObject({ count: 1, volumeMinor: '1000000', commissionBps: 100, ledgerBalanceMinor: '1000000' });
      expect(row.progress.unsettledMinor).toBe('1000000');

      const csv = await h.api('GET', `/admin/reports/settlements.csv?from=${today}&to=${today}`, { token: requester.token });
      expect(csv.status).toBe(200);
      expect(String(csv.headers['content-type'])).toContain('text/csv');
      expect(String(csv.headers['content-disposition'])).toContain('attachment');
      expect(String(csv.body)).toContain('partner_cash');

      const audit = await h.db.db.execute(sql`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'admin.report.export'`);
      expect(Number((audit.rows[0] as { n: number }).n)).toBeGreaterThanOrEqual(1);

      expectError(await h.api('GET', '/admin/reports/settlements?from=bad', { token: requester.token }), 400, 'INVALID_DATE');
    });

    it('exports partner redemptions to the scoped actor only', async () => {
      const a = await newPartner();
      const b = await newPartner();
      await redeemAt(a.cashier, '1000000');
      await redeemAt(b.cashier, '2000000');
      const adminA = await h.createPartnerStaff({ partnerId: a.partnerId, shopId: null, role: 'partner_admin' });
      const tokenA = (await h.partnerLogin(adminA.email, adminA.password, adminA.totpSecret)).body.token as string;
      const csv = await h.api('GET', `/partner/reports/redemptions.csv?from=${today}&to=${today}`, { token: tokenA });
      expect(csv.status).toBe(200);
      const text = String(csv.body);
      expect(text).toContain('1000000');
      expect(text).not.toContain('2000000');
      expect((await h.api('GET', `/partner/reports/summary?from=${today}&to=${today}`, { token: a.cashier })).status).toBe(403);
    });
  });

  describe('database guards', () => {
    it('does not let the runtime role delete settlements or post a second active item', async () => {
      const partner = await newPartner();
      await redeemAt(partner.cashier, '1000000');
      const proposed = await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId });
      await expect(h.db.db.delete(settlements).where(eq(settlements.id, proposed.body.id))).rejects.toThrow();
      const [item] = await h.db.db.select().from(settlementItems).where(eq(settlementItems.settlementId, proposed.body.id));
      const second = await propose(requester.token, { kind: 'partner_cash', subjectId: partner.partnerId });
      expect(second.status).toBe(422);
      await expect(
        h.db.db.insert(settlementItems).values({
          settlementId: proposed.body.id,
          partnerPaymentCodeId: item!.partnerPaymentCodeId,
          amountMinor: item!.amountMinor,
        }),
      ).rejects.toThrow();
    });
  });
});
