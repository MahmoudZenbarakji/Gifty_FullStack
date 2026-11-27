/**
 * Formats integer minor units (two implied decimals) with BigInt math only; never floats.
 * Whole amounts omit the fraction, e.g. 5_000_000 -> "50,000 SYP" in en or Arabic digits in ar.
 */
export function formatMinorAmount(
  amountMinor: string | bigint,
  currencyCode: string,
  locale: 'ar' | 'en' = 'en',
  minorDigits = 2,
): string {
  const value = typeof amountMinor === 'bigint' ? amountMinor : BigInt(amountMinor);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const factor = 10n ** BigInt(minorDigits);
  const whole = abs / factor;
  const fraction = abs % factor;
  const intl = locale === 'ar' ? 'ar-SY' : 'en-US';
  const wholeText = new Intl.NumberFormat(intl, { useGrouping: true }).format(whole);
  let text = wholeText;
  if (fraction !== 0n) {
    const fractionText = fraction.toString().padStart(minorDigits, '0').replace(/0+$/, '');
    const separator = locale === 'ar' ? '٫' : '.';
    const digits =
      locale === 'ar'
        ? fractionText.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)] ?? d)
        : fractionText;
    text = `${wholeText}${separator}${digits}`;
  }
  return `${negative ? '-' : ''}${text} ${currencyCode}`;
}

/**
 * Parses a user-typed major-unit amount ("1500", "1,500.50", Arabic digits allowed) into integer
 * minor units as a string, using string math only. Returns null for anything that is not a
 * positive amount with at most `minorDigits` decimals.
 */
export function parseMajorToMinor(input: string, minorDigits = 2): string | null {
  const normalized = input
    .trim()
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u066c,\s]/g, '')
    .replace(/\u066b/g, '.');
  const match = /^(\d{1,13})(?:\.(\d+))?$/.exec(normalized);
  if (!match) return null;
  const whole = match[1] ?? '';
  const fraction = match[2] ?? '';
  if (fraction.length > minorDigits) return null;
  const minor = BigInt(whole) * 10n ** BigInt(minorDigits) + BigInt(fraction.padEnd(minorDigits, '0') || '0');
  return minor > 0n ? minor.toString() : null;
}
