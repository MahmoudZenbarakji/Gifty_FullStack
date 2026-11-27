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
