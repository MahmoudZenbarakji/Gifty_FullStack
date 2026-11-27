import { z } from 'zod';

/**
 * ISO-4217 3-letter uppercase currency code (e.g. SYP, USD).
 * Primary pilot currency inside Syria remains configurable per merchant/catalog;
 * every monetary table and transfer carries an explicit currencyCode.
 */
export const currencyCodeSchema = z
  .string()
  .regex(/^[A-Z]{3}$/, 'Currency code must be a 3-letter uppercase ISO-4217 code');

export type CurrencyCode = string;

/**
 * Branded integer minor units stored as BigInt in TypeScript and BIGINT in PostgreSQL.
 * Floating-point numbers are strictly rejected to prevent rounding discrepancies.
 */
export type MinorUnits = bigint & { readonly __brand: 'MinorUnits' };

export interface MoneyAmount {
  readonly amountMinor: MinorUnits;
  readonly currencyCode: CurrencyCode;
}

export function toMinorUnits(value: bigint | number | string): MinorUnits {
  if (typeof value === 'bigint') {
    return value as MinorUnits;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(
        `Money amount must be a safe integer in minor units; received ${String(value)}`,
      );
    }
    return BigInt(value) as MinorUnits;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new RangeError(
        `Money amount string must be an integer in minor units; received "${value}"`,
      );
    }
    return BigInt(trimmed) as MinorUnits;
  }
  throw new TypeError('Unsupported money amount input');
}

export function assertPositiveMinorUnits(amountMinor: MinorUnits, label = 'amountMinor'): void {
  if (amountMinor <= 0n) {
    throw new RangeError(`${label} must be strictly greater than zero`);
  }
}

export function assertNonNegativeMinorUnits(amountMinor: MinorUnits, label = 'amountMinor'): void {
  if (amountMinor < 0n) {
    throw new RangeError(`${label} must not be negative`);
  }
}

export function createMoney(
  amountMinor: bigint | number | string,
  currencyCode: string,
): MoneyAmount {
  const parsedCurrency = currencyCodeSchema.parse(currencyCode);
  return {
    amountMinor: toMinorUnits(amountMinor),
    currencyCode: parsedCurrency,
  };
}

export function addMoney(a: MoneyAmount, b: MoneyAmount): MoneyAmount {
  assertSameCurrency(a.currencyCode, b.currencyCode);
  return {
    amountMinor: (a.amountMinor + b.amountMinor) as MinorUnits,
    currencyCode: a.currencyCode,
  };
}

export function subtractMoney(a: MoneyAmount, b: MoneyAmount): MoneyAmount {
  assertSameCurrency(a.currencyCode, b.currencyCode);
  return {
    amountMinor: (a.amountMinor - b.amountMinor) as MinorUnits,
    currencyCode: a.currencyCode,
  };
}

export function assertSameCurrency(a: CurrencyCode, b: CurrencyCode): void {
  if (a !== b) {
    throw new Error(`Currency mismatch: expected ${a}, got ${b}`);
  }
}

/**
 * Formats integer minor units as a display string without using binary floating-point math.
 */
export function formatMinorUnits(
  amountMinor: MinorUnits,
  currencyCode: CurrencyCode,
  minorUnitDecimals = 2,
): string {
  const negative = amountMinor < 0n;
  const abs = negative ? -amountMinor : amountMinor;
  if (minorUnitDecimals <= 0) {
    return `${negative ? '-' : ''}${abs.toString()} ${currencyCode}`;
  }
  const factor = 10n ** BigInt(minorUnitDecimals);
  const whole = abs / factor;
  const fraction = (abs % factor).toString().padStart(minorUnitDecimals, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${fraction} ${currencyCode}`;
}
