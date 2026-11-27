import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { ApprovalActionType, CreateApprovalBody, GiftCardStatus, LedgerLinePreviewDto } from '@gifty/contracts';
import {
  cardBalanceCorrections,
  cardDeductions,
  giftCards,
  ledgerTransactions,
  orders,
  partnerPaymentCodes,
  settlementItems,
  type DbExecutor,
  type LedgerAccountSpec,
} from '@gifty/db';
import { maskCardCode, planCardCorrection, type CorrectionPlan, type CorrectionRequest } from '@gifty/domain';

export const LEDGER_TX_CARD_ADJUST = 'card_balance_adjust';
export const LEDGER_TX_DEDUCT_REVERSAL = 'card_deduct_reversal';
export const LEDGER_TX_REDEEM_VOID = 'card_redeem_void';

/** What an approval request stores in `payload_json`; it is all the approver needs to execute it. */
export interface CorrectionPayload {
  readonly type: ApprovalActionType;
  readonly cardId: string;
  readonly currencyCode: string;
  readonly amountMinor: string;
  readonly direction: 'credit' | 'debit';
  readonly deductionId?: string;
  readonly paymentCodeId?: string;
  readonly sourceReference: string | null;
}

export interface CorrectionSnapshot {
  readonly balanceMinor: string;
  readonly status: GiftCardStatus;
  readonly faceValueMinor: string;
  readonly maskedCode: string;
}

export interface CorrectionPreview {
  readonly balanceMinor: string;
  readonly status: GiftCardStatus;
  readonly deltaMinor: string;
  readonly ledgerLines: readonly LedgerLinePreviewDto[];
}

interface LedgerLineSpec {
  readonly account: LedgerAccountSpec;
  readonly direction: 'debit' | 'credit';
  readonly amountMinor: bigint;
}

export type ResolvedCorrection =
  | {
      readonly ok: true;
      readonly card: typeof giftCards.$inferSelect;
      readonly targetType: 'gift_card' | 'card_deduction' | 'partner_payment_code';
      readonly targetId: string;
      readonly payload: CorrectionPayload;
      readonly plan: Extract<CorrectionPlan, { ok: true }>;
      readonly txType: string;
      readonly reversalOfTxId: string | undefined;
      readonly lines: readonly LedgerLineSpec[];
    }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string };

const REJECTION_MESSAGES: Record<string, string> = {
  INVALID_AMOUNT: 'The correction amount must be positive',
  CARD_VOIDED: 'This card was voided and cannot be corrected',
  INSUFFICIENT_BALANCE: 'The debit exceeds the current card balance',
  EXCEEDS_FACE_VALUE: 'The card balance cannot exceed its face value',
  CARD_NOT_UNSPENT: 'A Redeem can only be voided while the card is unspent (balance equals the cash collected)',
};

function liabilityAccount(card: typeof giftCards.$inferSelect): LedgerAccountSpec {
  return {
    code: `GIFT_CARD_LIABILITY:${card.merchantId}:${card.currencyCode}`,
    name: 'Outstanding gift-card balances',
    accountType: 'liability',
    currencyCode: card.currencyCode,
    merchantId: card.merchantId,
  };
}

/**
 * Resolves a maker-checker correction against the current database state and plans its
 * compensating ledger entry. Used twice: when the request is raised (to validate and build the
 * before/after preview) and again when it is approved, on row-locked data, so the approver can
 * only ever execute exactly what was previewed.
 *
 * Ledger rules (every correction is one balanced transaction that moves the card liability by
 * exactly the card balance change, so liability = SUM(card balances) always holds):
 *  - balance adjustment credit: Dr CARD_BALANCE_ADJUSTMENTS (company expense) / Cr card liability;
 *    debit is the mirror image.
 *  - deduction reversal: Dr merchant settlement payable / Cr card liability, linked to the
 *    original deduction transaction.
 *  - Redeem void: Dr card liability / Cr partner cash held, linked to the original issuance.
 */
@Injectable()
export class CardCorrectionsService {
  async resolve(ex: DbExecutor, body: CreateApprovalBody | CorrectionPayload, lock: boolean): Promise<ResolvedCorrection> {
    const loadCard = async (where: ReturnType<typeof eq>) => {
      const query = ex.select().from(giftCards).where(where).limit(1);
      const [card] = lock ? await query.for('update') : await query;
      return card;
    };

    if (body.type === 'balance_adjustment') {
      const card = await loadCard(eq(giftCards.id, body.cardId));
      if (!card) return notFound('CARD_NOT_FOUND', 'Card not found');
      const amount = BigInt(body.amountMinor);
      const expenseAccount: LedgerAccountSpec = {
        code: `CARD_BALANCE_ADJUSTMENTS:${card.currencyCode}`,
        name: 'Approved card balance adjustments (company expense / recovery)',
        accountType: 'expense',
        currencyCode: card.currencyCode,
      };
      const credit = body.direction === 'credit';
      return this.finish(card, {
        targetType: 'gift_card',
        targetId: card.id,
        request: { kind: 'balance_adjustment', direction: body.direction, amountMinor: amount },
        payload: {
          type: 'balance_adjustment',
          cardId: card.id,
          currencyCode: card.currencyCode,
          amountMinor: amount.toString(),
          direction: body.direction,
          sourceReference: null,
        },
        txType: LEDGER_TX_CARD_ADJUST,
        reversalOfTxId: undefined,
        lines: [
          { account: expenseAccount, direction: credit ? 'debit' : 'credit', amountMinor: amount },
          { account: liabilityAccount(card), direction: credit ? 'credit' : 'debit', amountMinor: amount },
        ],
      });
    }

    if (body.type === 'deduction_reversal') {
      const deductionId = body.deductionId;
      if (!deductionId) return notFound('DEDUCTION_NOT_FOUND', 'Deduction not found');
      const [deduction] = await ex.select().from(cardDeductions).where(eq(cardDeductions.id, deductionId)).limit(1);
      if (!deduction) return notFound('DEDUCTION_NOT_FOUND', 'Deduction not found');
      const card = await loadCard(eq(giftCards.id, deduction.giftCardId));
      if (!card) return notFound('CARD_NOT_FOUND', 'Card not found');
      const [already] = await ex
        .select({ id: cardBalanceCorrections.id })
        .from(cardBalanceCorrections)
        .where(eq(cardBalanceCorrections.cardDeductionId, deduction.id))
        .limit(1);
      if (already) return conflict('DEDUCTION_ALREADY_REVERSED', 'This deduction was already reversed');
      if (lock) await lockSettlementItem(ex, deduction.id);
      const [settled] = await ex
        .select({ id: settlementItems.id })
        .from(settlementItems)
        .where(and(eq(settlementItems.cardDeductionId, deduction.id), eq(settlementItems.active, true)))
        .limit(1);
      if (settled) {
        return conflict(
          'ITEM_IN_SETTLEMENT',
          'This deduction is part of a live settlement; reject or cancel the settlement first',
        );
      }
      const payable: LedgerAccountSpec = {
        code: `MERCHANT_SETTLEMENT_PAYABLE:${deduction.merchantId}:${deduction.currencyCode}`,
        name: 'Owed to the merchant for card redemptions',
        accountType: 'liability',
        currencyCode: deduction.currencyCode,
        merchantId: deduction.merchantId,
      };
      return this.finish(card, {
        targetType: 'card_deduction',
        targetId: deduction.id,
        request: { kind: 'deduction_reversal', amountMinor: deduction.amountMinor },
        payload: {
          type: 'deduction_reversal',
          cardId: card.id,
          currencyCode: card.currencyCode,
          amountMinor: deduction.amountMinor.toString(),
          direction: 'credit',
          deductionId: deduction.id,
          sourceReference: deduction.receiptNumber,
        },
        txType: LEDGER_TX_DEDUCT_REVERSAL,
        reversalOfTxId: deduction.ledgerTransactionId,
        lines: [
          { account: payable, direction: 'debit', amountMinor: deduction.amountMinor },
          { account: liabilityAccount(card), direction: 'credit', amountMinor: deduction.amountMinor },
        ],
      });
    }

    const paymentCodeId = body.paymentCodeId;
    if (!paymentCodeId) return notFound('PAYMENT_CODE_NOT_FOUND', 'Payment code not found');
    const [redeem] = await ex
      .select({ code: partnerPaymentCodes, order: orders })
      .from(partnerPaymentCodes)
      .innerJoin(orders, eq(orders.id, partnerPaymentCodes.orderId))
      .where(eq(partnerPaymentCodes.id, paymentCodeId))
      .limit(1);
    if (!redeem) return notFound('PAYMENT_CODE_NOT_FOUND', 'Payment code not found');
    const [already] = await ex
      .select({ id: cardBalanceCorrections.id })
      .from(cardBalanceCorrections)
      .where(eq(cardBalanceCorrections.partnerPaymentCodeId, redeem.code.id))
      .limit(1);
    if (already) return conflict('REDEEM_ALREADY_VOIDED', 'This Redeem was already voided');
    if (redeem.code.status !== 'paid' || !redeem.code.redeemedPartnerId || redeem.order.paymentMethod !== 'partner_cash') {
      return conflict('NOT_A_PARTNER_REDEEM', 'Only a completed partner cash Redeem can be voided');
    }
    const card = await loadCard(eq(giftCards.orderId, redeem.order.id));
    if (!card) return notFound('CARD_NOT_FOUND', 'No card was issued for this Redeem');
    if (lock) await lockSettlementItem(ex, redeem.code.id);
    const [settled] = await ex
      .select({ id: settlementItems.id })
      .from(settlementItems)
      .where(and(eq(settlementItems.partnerPaymentCodeId, redeem.code.id), eq(settlementItems.active, true)))
      .limit(1);
    if (settled) {
      return conflict(
        'ITEM_IN_SETTLEMENT',
        'This Redeem is part of a live settlement; reject or cancel the settlement first',
      );
    }
    const [issue] = await ex
      .select({ id: ledgerTransactions.id })
      .from(ledgerTransactions)
      .where(
        and(
          eq(ledgerTransactions.txType, 'card_issue'),
          eq(ledgerTransactions.referenceType, 'gift_card'),
          eq(ledgerTransactions.referenceId, card.id),
        ),
      )
      .limit(1);
    const cashHeld: LedgerAccountSpec = {
      code: `PARTNER_CASH_HELD:${redeem.code.redeemedPartnerId}:${redeem.code.currencyCode}`,
      name: 'Cash collected by partner, owed to the company',
      accountType: 'asset',
      currencyCode: redeem.code.currencyCode,
      partnerId: redeem.code.redeemedPartnerId,
    };
    return this.finish(card, {
      targetType: 'partner_payment_code',
      targetId: redeem.code.id,
      request: { kind: 'redeem_void', collectedMinor: redeem.code.amountMinor },
      payload: {
        type: 'redeem_void',
        cardId: card.id,
        currencyCode: card.currencyCode,
        amountMinor: redeem.code.amountMinor.toString(),
        direction: 'debit',
        paymentCodeId: redeem.code.id,
        sourceReference: redeem.order.orderNumber,
      },
      txType: LEDGER_TX_REDEEM_VOID,
      reversalOfTxId: issue?.id,
      lines: [
        { account: liabilityAccount(card), direction: 'debit', amountMinor: card.balanceMinor },
        { account: cashHeld, direction: 'credit', amountMinor: card.balanceMinor },
      ],
    });
  }

  private finish(
    card: typeof giftCards.$inferSelect,
    input: {
      targetType: 'gift_card' | 'card_deduction' | 'partner_payment_code';
      targetId: string;
      request: CorrectionRequest;
      payload: CorrectionPayload;
      txType: string;
      reversalOfTxId: string | undefined;
      lines: readonly LedgerLineSpec[];
    },
  ): ResolvedCorrection {
    const plan = planCardCorrection(
      { status: card.status, balanceMinor: card.balanceMinor, faceValueMinor: card.faceValueMinor },
      input.request,
    );
    if (!plan.ok) {
      return conflict(plan.code, REJECTION_MESSAGES[plan.code] ?? 'Correction not allowed');
    }
    return {
      ok: true,
      card,
      targetType: input.targetType,
      targetId: input.targetId,
      payload: input.payload,
      plan,
      txType: input.txType,
      reversalOfTxId: input.reversalOfTxId,
      lines: input.lines,
    };
  }

  snapshot(card: typeof giftCards.$inferSelect): CorrectionSnapshot {
    return {
      balanceMinor: card.balanceMinor.toString(),
      status: card.status,
      faceValueMinor: card.faceValueMinor.toString(),
      maskedCode: maskCardCode(card.codeLast4),
    };
  }

  preview(resolved: Extract<ResolvedCorrection, { ok: true }>): CorrectionPreview {
    return {
      balanceMinor: resolved.plan.balanceAfterMinor.toString(),
      status: resolved.plan.statusAfter,
      deltaMinor: resolved.plan.deltaMinor.toString(),
      ledgerLines: resolved.lines.map((line) => ({
        accountCode: line.account.code,
        direction: line.direction,
        amountMinor: line.amountMinor.toString(),
      })),
    };
  }
}

/** Same per-item advisory lock the settlement triggers take, so a void and a proposal cannot interleave. */
async function lockSettlementItem(ex: DbExecutor, itemId: string): Promise<void> {
  await ex.execute(sql`SELECT pg_advisory_xact_lock(gifty_settlement_item_lock_key(${itemId}::uuid))`);
}

function notFound(code: string, message: string): ResolvedCorrection {
  return { ok: false, status: 404, code, message };
}

function conflict(code: string, message: string): ResolvedCorrection {
  return { ok: false, status: 409, code, message };
}
