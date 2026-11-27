export const CORRECTION_KINDS = ['balance_adjustment', 'deduction_reversal', 'redeem_void'] as const;
export type CorrectionKind = (typeof CORRECTION_KINDS)[number];

export const GIFT_CARD_STATUSES = [
  'active',
  'partially_used',
  'fully_used',
  'expired',
  'blocked',
  'voided',
] as const;
export type GiftCardStatusValue = (typeof GIFT_CARD_STATUSES)[number];

export interface CorrectionCardState {
  readonly status: GiftCardStatusValue;
  readonly balanceMinor: bigint;
  readonly faceValueMinor: bigint;
}

export type CorrectionRequest =
  | { readonly kind: 'balance_adjustment'; readonly direction: 'credit' | 'debit'; readonly amountMinor: bigint }
  | { readonly kind: 'deduction_reversal'; readonly amountMinor: bigint }
  /** `collectedMinor` is the cash the partner recorded for the Redeem that issued the card. */
  | { readonly kind: 'redeem_void'; readonly collectedMinor: bigint };

export type CorrectionRejection =
  | 'INVALID_AMOUNT'
  | 'CARD_VOIDED'
  | 'INSUFFICIENT_BALANCE'
  | 'EXCEEDS_FACE_VALUE'
  | 'CARD_NOT_UNSPENT';

export type CorrectionPlan =
  | {
      readonly ok: true;
      /** Signed change to the card balance (positive = credit back to the card). */
      readonly deltaMinor: bigint;
      readonly balanceBeforeMinor: bigint;
      readonly balanceAfterMinor: bigint;
      readonly statusBefore: GiftCardStatusValue;
      readonly statusAfter: GiftCardStatusValue;
    }
  | { readonly ok: false; readonly code: CorrectionRejection };

/**
 * Lifecycle status after an admin correction changed the balance. Blocked and expired cards keep
 * their status (a correction is not an unblock or an expiry extension); otherwise the usage status
 * follows the new balance.
 */
export function statusAfterBalanceChange(
  status: GiftCardStatusValue,
  balanceMinor: bigint,
  faceValueMinor: bigint,
): GiftCardStatusValue {
  if (status === 'blocked' || status === 'expired' || status === 'voided') {
    return status;
  }
  if (balanceMinor === 0n) return 'fully_used';
  if (balanceMinor === faceValueMinor) return 'active';
  return 'partially_used';
}

/**
 * Pure maker-checker correction math. The rules keep the card inside its DB bounds
 * (0 <= balance <= face value) so every approved correction can be posted as one balanced
 * compensating ledger transaction that moves the card liability by exactly `deltaMinor`:
 *  - balance adjustment: credit up to the face value, debit up to the current balance;
 *  - deduction reversal: gives the deducted amount back, never above the face value;
 *  - Redeem void: only while the card is unspent (balance = face value = the cash collected);
 *    the whole liability is reversed and the card becomes `voided`.
 */
export function planCardCorrection(card: CorrectionCardState, request: CorrectionRequest): CorrectionPlan {
  if (card.status === 'voided') {
    return { ok: false, code: 'CARD_VOIDED' };
  }

  let delta: bigint;
  switch (request.kind) {
    case 'balance_adjustment':
      if (request.amountMinor <= 0n) return { ok: false, code: 'INVALID_AMOUNT' };
      delta = request.direction === 'credit' ? request.amountMinor : -request.amountMinor;
      break;
    case 'deduction_reversal':
      if (request.amountMinor <= 0n) return { ok: false, code: 'INVALID_AMOUNT' };
      delta = request.amountMinor;
      break;
    case 'redeem_void':
      if (request.collectedMinor <= 0n) return { ok: false, code: 'INVALID_AMOUNT' };
      if (card.balanceMinor !== card.faceValueMinor || card.faceValueMinor !== request.collectedMinor) {
        return { ok: false, code: 'CARD_NOT_UNSPENT' };
      }
      return {
        ok: true,
        deltaMinor: -card.balanceMinor,
        balanceBeforeMinor: card.balanceMinor,
        balanceAfterMinor: 0n,
        statusBefore: card.status,
        statusAfter: 'voided',
      };
  }

  const after = card.balanceMinor + delta;
  if (after < 0n) return { ok: false, code: 'INSUFFICIENT_BALANCE' };
  if (after > card.faceValueMinor) return { ok: false, code: 'EXCEEDS_FACE_VALUE' };
  return {
    ok: true,
    deltaMinor: delta,
    balanceBeforeMinor: card.balanceMinor,
    balanceAfterMinor: after,
    statusBefore: card.status,
    statusAfter: statusAfterBalanceChange(card.status, after, card.faceValueMinor),
  };
}
