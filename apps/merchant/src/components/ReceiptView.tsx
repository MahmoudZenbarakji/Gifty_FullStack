import type { DeductionReceiptDto } from '@gifty/contracts';
import { getTranslations } from 'next-intl/server';
import { dateTime, money } from '@/lib/format';
import { ReceiptActions } from './ReceiptActions';
import { receiptText, type ReceiptLabels } from '@/lib/receipt';

export async function ReceiptView({ receipt, locale }: { receipt: DeductionReceiptDto; locale: string }) {
  const t = await getTranslations('receipt');
  const pick = (ar: string, en: string) => (locale === 'ar' ? ar : en);
  const labels: ReceiptLabels = {
    title: t('title'),
    number: t('number'),
    merchant: t('merchant'),
    branch: t('branch'),
    card: t('card'),
    date: t('date'),
    amount: t('amount'),
    before: t('before'),
    after: t('after'),
    cashier: t('cashier'),
    reference: t('reference'),
    footer: t('footer'),
  };

  return (
    <div className="gifty-stack">
      <article className="gifty-receipt" data-testid="receipt">
        <h2>{t('title')}</h2>
        <p className="gifty-muted" dir="ltr">{receipt.receiptNumber}</p>
        <hr className="gifty-receipt-rule" />
        <dl className="gifty-kv">
          <div className="gifty-kv-row"><dt>{t('merchant')}</dt><dd>{pick(receipt.merchantNameAr, receipt.merchantNameEn)}</dd></div>
          <div className="gifty-kv-row"><dt>{t('branch')}</dt><dd>{pick(receipt.branchNameAr, receipt.branchNameEn)}</dd></div>
          <div className="gifty-kv-row"><dt>{t('card')}</dt><dd dir="ltr">{receipt.maskedCode}</dd></div>
          <div className="gifty-kv-row"><dt>{t('date')}</dt><dd>{dateTime(receipt.spentAt, locale)}</dd></div>
          {receipt.reference ? <div className="gifty-kv-row"><dt>{t('reference')}</dt><dd dir="auto">{receipt.reference}</dd></div> : null}
          <div className="gifty-kv-row"><dt>{t('cashier')}</dt><dd dir="auto">{receipt.cashierName ?? '-'}</dd></div>
        </dl>
        <hr className="gifty-receipt-rule" />
        <dl className="gifty-kv">
          <div className="gifty-kv-row"><dt>{t('before')}</dt><dd>{money(receipt.balanceBeforeMinor, receipt.currencyCode, locale)}</dd></div>
          <div className="gifty-kv-row"><dt><strong>{t('amount')}</strong></dt><dd><strong data-testid="receipt-amount">{money(receipt.amountMinor, receipt.currencyCode, locale)}</strong></dd></div>
          <div className="gifty-kv-row"><dt>{t('after')}</dt><dd data-testid="receipt-balance-after">{money(receipt.balanceAfterMinor, receipt.currencyCode, locale)}</dd></div>
        </dl>
        <hr className="gifty-receipt-rule" />
        <p className="gifty-muted">{t('footer')}</p>
      </article>
      <ReceiptActions text={receiptText(receipt, labels, locale)} filename={`${receipt.receiptNumber}.txt`} />
    </div>
  );
}
