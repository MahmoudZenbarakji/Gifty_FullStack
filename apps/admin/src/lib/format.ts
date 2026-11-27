import { formatMinorAmount } from '@gifty/contracts';

export function money(amountMinor: string, currencyCode: string, locale: string): string {
  return formatMinorAmount(amountMinor, currencyCode, locale === 'ar' ? 'ar' : 'en');
}

/** Signed amount with an explicit "+" for credits, so corrections read unambiguously. */
export function signedMoney(amountMinor: string, currencyCode: string, locale: string): string {
  const text = money(amountMinor, currencyCode, locale);
  return BigInt(amountMinor) > 0n ? `+${text}` : text;
}

export function dateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-SY' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Damascus',
  }).format(new Date(iso));
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

/** Basis points as a percentage, e.g. 250 -> "2.5%". */
export function bpsPercent(bps: number): string {
  return `${(bps / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
}

export function dateOnly(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-SY' : 'en-GB', {
    dateStyle: 'medium',
    timeZone: 'Asia/Damascus',
  }).format(new Date(iso));
}
