import { formatMinorAmount } from '@gifty/contracts';

export function money(amountMinor: string, currencyCode: string, locale: string): string {
  const text = formatMinorAmount(amountMinor, currencyCode, locale === 'ar' ? 'ar' : 'en');
  return text;
}

export function dateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-SY' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Damascus',
  }).format(new Date(iso));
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
