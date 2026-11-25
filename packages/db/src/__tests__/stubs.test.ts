import { describe, expect, it } from 'vitest';
import {
  computeIdempotencyRequestHash,
  redactSensitiveFields,
  validateBalancedLedgerLines,
} from '../stubs';

describe('@gifty/db ledger invariants', () => {
  it('accepts balanced integer minor-unit double-entry lines', () => {
    const validated = validateBalancedLedgerLines('SYP', [
      { accountId: 'acc-partner-cash', direction: 'debit', amountMinor: 500_000n, currencyCode: 'SYP' },
      { accountId: 'acc-card-liability', direction: 'credit', amountMinor: 500_000n, currencyCode: 'SYP' },
    ]);

    expect(validated).toHaveLength(2);
    expect(validated[0]?.amountMinor).toBe(500_000n);
  });

  it('rejects imbalanced entries', () => {
    expect(() =>
      validateBalancedLedgerLines('SYP', [
        { accountId: 'a', direction: 'debit', amountMinor: 100n, currencyCode: 'SYP' },
        { accountId: 'b', direction: 'credit', amountMinor: 99n, currencyCode: 'SYP' },
      ]),
    ).toThrow('Unbalanced ledger transaction');
  });

  it('rejects zero, negative, or floating-point amounts', () => {
    expect(() =>
      validateBalancedLedgerLines('SYP', [
        { accountId: 'a', direction: 'debit', amountMinor: 0, currencyCode: 'SYP' },
        { accountId: 'b', direction: 'credit', amountMinor: 0, currencyCode: 'SYP' },
      ]),
    ).toThrow(RangeError);

    expect(() =>
      validateBalancedLedgerLines('SYP', [
        { accountId: 'a', direction: 'debit', amountMinor: 12.5, currencyCode: 'SYP' },
        { accountId: 'b', direction: 'credit', amountMinor: 12.5, currencyCode: 'SYP' },
      ]),
    ).toThrow(RangeError);
  });

  it('rejects mixed currencies in one transaction', () => {
    expect(() =>
      validateBalancedLedgerLines('SYP', [
        { accountId: 'a', direction: 'debit', amountMinor: 100, currencyCode: 'SYP' },
        { accountId: 'b', direction: 'credit', amountMinor: 100, currencyCode: 'USD' },
      ]),
    ).toThrow('Currency mismatch');
  });
});

describe('@gifty/db audit redaction & idempotency hashing', () => {
  it('redacts sensitive keys recursively in audit metadata', () => {
    const redacted = redactSensitiveFields({
      orderId: 'ord_1',
      cardCode: 'ABCD-1234',
      nested: { otp: '998877', pin: '1234', safe: 'ok' },
    });

    expect(redacted).toEqual({
      orderId: 'ord_1',
      cardCode: '[REDACTED]',
      nested: { otp: '[REDACTED]', pin: '[REDACTED]', safe: 'ok' },
    });
  });

  it('produces identical hashes regardless of object key order', () => {
    const hashA = computeIdempotencyRequestHash({ amountMinor: '50000', cardId: 'c1' });
    const hashB = computeIdempotencyRequestHash({ cardId: 'c1', amountMinor: '50000' });
    const hashC = computeIdempotencyRequestHash({ cardId: 'c1', amountMinor: '60000' });

    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(hashC);
  });
});
