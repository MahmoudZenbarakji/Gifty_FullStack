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
