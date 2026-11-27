import type { DeductionReceiptDto } from '@gifty/contracts';
import { dateTime, money } from './format';

export interface ReceiptLabels {
  readonly title: string;
  readonly number: string;
  readonly merchant: string;
  readonly branch: string;
  readonly card: string;
  readonly date: string;
  readonly amount: string;
  readonly before: string;
  readonly after: string;
  readonly cashier: string;
  readonly reference: string;
  readonly footer: string;
}

/** Plain-text receipt used for the download (the on-screen receipt renders the same fields). */
export function receiptText(receipt: DeductionReceiptDto, labels: ReceiptLabels, locale: string): string {
  const pick = (ar: string, en: string) => (locale === 'ar' ? ar : en);
  const rows: [string, string][] = [
    [labels.number, receipt.receiptNumber],
    [labels.merchant, pick(receipt.merchantNameAr, receipt.merchantNameEn)],
    [labels.branch, pick(receipt.branchNameAr, receipt.branchNameEn)],
    [labels.card, receipt.maskedCode],
    [labels.date, dateTime(receipt.spentAt, locale)],
    [labels.amount, money(receipt.amountMinor, receipt.currencyCode, locale)],
    [labels.before, money(receipt.balanceBeforeMinor, receipt.currencyCode, locale)],
    [labels.after, money(receipt.balanceAfterMinor, receipt.currencyCode, locale)],
    [labels.cashier, receipt.cashierName ?? '-'],
  ];
  if (receipt.reference) rows.push([labels.reference, receipt.reference]);
  return [`GIFTY - ${labels.title}`, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', labels.footer, ''].join('\n');
}
