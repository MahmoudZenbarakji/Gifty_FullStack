/** Rates are basis points (1 bps = 0.01%); 10_000 would be 100% and is never a valid commission. */
export const MAX_COMMISSION_BPS = 9_999;

export type SettlementKindValue = 'partner_cash' | 'merchant_payout';

export interface SettlementAmounts {
  readonly grossMinor: bigint;
  readonly commissionBps: number;
  readonly commissionMinor: bigint;
  readonly netMinor: bigint;
}

export function isValidCommissionBps(bps: number): boolean {
  return Number.isInteger(bps) && bps >= 0 && bps <= MAX_COMMISSION_BPS;
}

/**
 * Commission on a gross amount in minor units, rounded half up. Pure integer math, so a settlement's
 * gross always equals commission + net exactly and the posted ledger entries balance.
 */
export function computeCommissionMinor(grossMinor: bigint, commissionBps: number): bigint {
  if (grossMinor < 0n) throw new RangeError('grossMinor must not be negative');
  if (!isValidCommissionBps(commissionBps)) throw new RangeError(`Invalid commission bps ${commissionBps}`);
  return (grossMinor * BigInt(commissionBps) + 5_000n) / 10_000n;
}

export function planSettlementAmounts(grossMinor: bigint, commissionBps: number): SettlementAmounts {
  const commissionMinor = computeCommissionMinor(grossMinor, commissionBps);
  return { grossMinor, commissionBps, commissionMinor, netMinor: grossMinor - commissionMinor };
}

/** Syria has no daylight saving time since 2022; reporting days are Damascus calendar days (UTC+3). */
export const REPORTING_TIME_ZONE = 'Asia/Damascus';
const DAMASCUS_OFFSET = '+03:00';
const DAY_MS = 86_400_000;
export const MAX_REPORT_RANGE_DAYS = 366;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDateOnly(value: string): boolean {
  const match = DATE_ONLY.exec(value);
  if (!match) return false;
  const [, y, m, d] = match;
  const parsed = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return (
    parsed.getUTCFullYear() === Number(y) &&
    parsed.getUTCMonth() === Number(m) - 1 &&
    parsed.getUTCDate() === Number(d)
  );
}

export function damascusDayStart(date: string): Date {
  if (!isValidDateOnly(date)) throw new RangeError(`Invalid date ${date}`);
  return new Date(`${date}T00:00:00${DAMASCUS_OFFSET}`);
}

/** The Damascus calendar day (YYYY-MM-DD) containing an instant. */
export function damascusDateOf(instant: Date): string {
  return new Date(instant.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
}

export interface ReportPeriod {
  /** Inclusive start instant. */
  readonly start: Date;
  /** Exclusive end instant: the earlier of the day after `toDate` and `now`. */
  readonly end: Date;
  readonly fromDate: string;
  readonly toDate: string;
}

export type ReportPeriodResult =
  | { readonly ok: true; readonly period: ReportPeriod }
  | { readonly ok: false; readonly code: 'INVALID_DATE' | 'INVALID_RANGE' | 'RANGE_TOO_LONG' | 'RANGE_IN_FUTURE' };

/**
 * Turns an inclusive Damascus date range into a half-open instant range. The end is capped at `now`
 * so a period never covers instants that have not happened yet (a settlement over "today" is frozen
 * at the moment it is proposed). Missing bounds default to the last `defaultDays` days up to today.
 */
export function resolveReportPeriod(
  input: { readonly from?: string | undefined; readonly to?: string | undefined },
  now: Date = new Date(),
  defaultDays = 30,
): ReportPeriodResult {
  const today = damascusDateOf(now);
  const toDate = input.to ?? today;
  const fromDate = input.from ?? damascusDateOf(new Date(damascusDayStart(toDate).getTime() - (defaultDays - 1) * DAY_MS));
  if (!isValidDateOnly(toDate) || !isValidDateOnly(fromDate)) return { ok: false, code: 'INVALID_DATE' };
  const start = damascusDayStart(fromDate);
  const dayAfterTo = new Date(damascusDayStart(toDate).getTime() + DAY_MS);
  if (dayAfterTo.getTime() <= start.getTime()) return { ok: false, code: 'INVALID_RANGE' };
  if (start.getTime() >= now.getTime()) return { ok: false, code: 'RANGE_IN_FUTURE' };
  if ((dayAfterTo.getTime() - start.getTime()) / DAY_MS > MAX_REPORT_RANGE_DAYS) {
    return { ok: false, code: 'RANGE_TOO_LONG' };
  }
  const end = dayAfterTo.getTime() > now.getTime() ? now : dayAfterTo;
  return { ok: true, period: { start, end, fromDate, toDate } };
}

/**
 * RFC 4180 CSV with spreadsheet-formula neutralisation: a cell that starts with `=`, `+`, `-`, `@`,
 * tab or CR is prefixed with an apostrophe so Excel/Sheets never evaluates attacker-influenced text
 * (names, references). Numbers and bigints are written verbatim.
 */
export function toCsv(headers: readonly string[], rows: readonly (readonly (string | number | bigint | null)[])[]): string {
  const cell = (value: string | number | bigint | null): string => {
    if (value === null) return '';
    let text = typeof value === 'string' ? value : value.toString();
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [headers.map(cell).join(','), ...rows.map((row) => row.map(cell).join(','))];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
