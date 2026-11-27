import { describe, expect, it } from 'vitest';
import {
  computeCommissionMinor,
  damascusDateOf,
  planSettlementAmounts,
  resolveReportPeriod,
  toCsv,
} from '../settlement';

describe('commission math', () => {
  it('rounds half up in integer minor units and always balances gross = commission + net', () => {
    expect(computeCommissionMinor(10_000n, 250)).toBe(250n);
    expect(computeCommissionMinor(1n, 5_000)).toBe(1n);
    expect(computeCommissionMinor(1n, 4_999)).toBe(0n);
    expect(computeCommissionMinor(0n, 100)).toBe(0n);
    for (const gross of [1n, 7n, 999n, 123_456_789_012n]) {
      for (const bps of [0, 1, 33, 250, 1_000, 9_999]) {
        const plan = planSettlementAmounts(gross, bps);
        expect(plan.commissionMinor + plan.netMinor).toBe(gross);
        expect(plan.netMinor >= 0n && plan.commissionMinor >= 0n).toBe(true);
      }
    }
  });

  it('rejects invalid rates and negative amounts', () => {
    expect(() => computeCommissionMinor(100n, 10_000)).toThrow(RangeError);
    expect(() => computeCommissionMinor(100n, -1)).toThrow(RangeError);
    expect(() => computeCommissionMinor(100n, 1.5)).toThrow(RangeError);
    expect(() => computeCommissionMinor(-1n, 10)).toThrow(RangeError);
  });
});

describe('report period', () => {
  const now = new Date('2026-03-10T10:00:00Z');

  it('uses Damascus calendar days and caps the end at now', () => {
    const result = resolveReportPeriod({ from: '2026-03-01', to: '2026-03-10' }, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.period.start.toISOString()).toBe('2026-02-28T21:00:00.000Z');
    expect(result.period.end.toISOString()).toBe(now.toISOString());
  });

  it('keeps a fully past period at the day after the end date', () => {
    const result = resolveReportPeriod({ from: '2026-03-01', to: '2026-03-02' }, now);
    expect(result.ok && result.period.end.toISOString()).toBe('2026-03-02T21:00:00.000Z');
  });

  it('defaults to the last 30 days including today', () => {
    const result = resolveReportPeriod({}, now);
    expect(result.ok && result.period.fromDate).toBe('2026-02-09');
    expect(result.ok && result.period.toDate).toBe('2026-03-10');
  });

  it('handles the date boundary around midnight Damascus time', () => {
    expect(damascusDateOf(new Date('2026-03-10T20:59:59Z'))).toBe('2026-03-10');
    expect(damascusDateOf(new Date('2026-03-10T21:00:00Z'))).toBe('2026-03-11');
  });

  it('rejects malformed, inverted, future and oversized ranges', () => {
    expect(resolveReportPeriod({ from: '2026-02-30' }, now)).toEqual({ ok: false, code: 'INVALID_DATE' });
    expect(resolveReportPeriod({ from: 'yesterday' }, now)).toEqual({ ok: false, code: 'INVALID_DATE' });
    expect(resolveReportPeriod({ from: '2026-03-05', to: '2026-03-01' }, now)).toEqual({ ok: false, code: 'INVALID_RANGE' });
    expect(resolveReportPeriod({ from: '2026-03-20', to: '2026-03-25' }, now)).toEqual({ ok: false, code: 'RANGE_IN_FUTURE' });
    expect(resolveReportPeriod({ from: '2024-01-01', to: '2026-03-01' }, now)).toEqual({ ok: false, code: 'RANGE_TOO_LONG' });
  });
});

describe('csv export', () => {
  it('quotes separators and neutralises spreadsheet formulas', () => {
    const csv = toCsv(['name', 'amount'], [
      ['=HYPERLINK("http://evil")', 5n],
      ['a,b', 12],
      ['plain', null],
      ['line\nbreak', -3],
    ]);
    const lines = csv.replace('\uFEFF', '').split('\r\n');
    expect(lines[0]).toBe('name,amount');
    expect(lines[1]).toBe('"\'=HYPERLINK(""http://evil"")",5');
    expect(lines[2]).toBe('"a,b",12');
    expect(lines[3]).toBe('plain,');
    expect(csv).toContain('"line\nbreak",-3');
  });
});
