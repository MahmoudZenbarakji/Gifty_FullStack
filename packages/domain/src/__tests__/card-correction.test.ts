import { describe, expect, it } from 'vitest';
import { planCardCorrection, statusAfterBalanceChange, type CorrectionCardState } from '../card-correction';

const card = (overrides: Partial<CorrectionCardState> = {}): CorrectionCardState => ({
  status: 'partially_used',
  balanceMinor: 600n,
  faceValueMinor: 1_000n,
  ...overrides,
});

describe('planCardCorrection', () => {
  it('credits up to the face value and recomputes the usage status', () => {
    const plan = planCardCorrection(card(), { kind: 'balance_adjustment', direction: 'credit', amountMinor: 400n });
    expect(plan).toEqual({
      ok: true,
      deltaMinor: 400n,
      balanceBeforeMinor: 600n,
      balanceAfterMinor: 1_000n,
      statusBefore: 'partially_used',
      statusAfter: 'active',
    });
    expect(planCardCorrection(card(), { kind: 'balance_adjustment', direction: 'credit', amountMinor: 401n })).toEqual({
      ok: false,
      code: 'EXCEEDS_FACE_VALUE',
    });
  });

  it('debits down to zero but never below', () => {
    const plan = planCardCorrection(card(), { kind: 'balance_adjustment', direction: 'debit', amountMinor: 600n });
    expect(plan).toMatchObject({ ok: true, deltaMinor: -600n, balanceAfterMinor: 0n, statusAfter: 'fully_used' });
    expect(planCardCorrection(card(), { kind: 'balance_adjustment', direction: 'debit', amountMinor: 601n })).toEqual({
      ok: false,
      code: 'INSUFFICIENT_BALANCE',
    });
  });

  it('rejects non-positive amounts', () => {
    expect(planCardCorrection(card(), { kind: 'balance_adjustment', direction: 'credit', amountMinor: 0n })).toEqual({
      ok: false,
      code: 'INVALID_AMOUNT',
    });
    expect(planCardCorrection(card(), { kind: 'deduction_reversal', amountMinor: -1n })).toEqual({
      ok: false,
      code: 'INVALID_AMOUNT',
    });
  });

  it('reverses a deduction back onto a fully used card', () => {
    const plan = planCardCorrection(card({ status: 'fully_used', balanceMinor: 0n }), {
      kind: 'deduction_reversal',
      amountMinor: 250n,
    });
    expect(plan).toMatchObject({ ok: true, deltaMinor: 250n, balanceAfterMinor: 250n, statusAfter: 'partially_used' });
  });

  it('voids a Redeem only while the card is unspent and the amounts match', () => {
    const unspent = card({ status: 'active', balanceMinor: 1_000n });
    expect(planCardCorrection(unspent, { kind: 'redeem_void', collectedMinor: 1_000n })).toEqual({
      ok: true,
      deltaMinor: -1_000n,
      balanceBeforeMinor: 1_000n,
      balanceAfterMinor: 0n,
      statusBefore: 'active',
      statusAfter: 'voided',
    });
    expect(planCardCorrection(card(), { kind: 'redeem_void', collectedMinor: 1_000n })).toEqual({
      ok: false,
      code: 'CARD_NOT_UNSPENT',
    });
    expect(planCardCorrection(unspent, { kind: 'redeem_void', collectedMinor: 999n })).toEqual({
      ok: false,
      code: 'CARD_NOT_UNSPENT',
    });
  });

  it('refuses any correction on a voided card', () => {
    const voided = card({ status: 'voided', balanceMinor: 0n });
    expect(planCardCorrection(voided, { kind: 'balance_adjustment', direction: 'credit', amountMinor: 1n })).toEqual({
      ok: false,
      code: 'CARD_VOIDED',
    });
  });

  it('keeps blocked and expired cards in their status', () => {
    expect(statusAfterBalanceChange('blocked', 0n, 1_000n)).toBe('blocked');
    expect(statusAfterBalanceChange('expired', 500n, 1_000n)).toBe('expired');
    expect(statusAfterBalanceChange('fully_used', 500n, 1_000n)).toBe('partially_used');
    expect(statusAfterBalanceChange('partially_used', 1_000n, 1_000n)).toBe('active');
  });
});
