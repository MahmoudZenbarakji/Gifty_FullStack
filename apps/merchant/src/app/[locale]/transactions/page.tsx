import type { DeductionListDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function TransactionsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
  }
  const t = await getTranslations('transactions');
  const result = await apiGet<DeductionListDto>('/merchant/deductions');
  const data = result.data;
  const pick = (ar: string, en: string) => (locale === 'ar' ? ar : en);

  return (
    <AppFrame locale={locale} signedIn title={t('title')} subtitle={t('subtitle')} switchPath="/transactions" active="transactions">
      <div className="gifty-wide">
        {data ? (
          <p>
            <span className="gifty-muted">{t('total')}</span>{' '}
            <strong className="gifty-amount" data-testid="today-total">{money(data.todayTotalMinor, data.currencyCode, locale)}</strong>
          </p>
        ) : null}
        {!data || data.items.length === 0 ? (
          <p className="gifty-alert gifty-alert--info">{t('empty')}</p>
        ) : (
          <ul className="gifty-list">
            {data.items.map((item) => (
              <li key={item.deductionId} className="gifty-list-item">
                <span>
                  <strong dir="ltr">{item.receiptNumber}</strong>
                  <br />
                  <span className="gifty-muted">
                    {dateTime(item.spentAt, locale)} · {pick(item.branchNameAr, item.branchNameEn)} · <span dir="ltr">{item.maskedCode}</span>
                  </span>
                  <br />
                  <Link href={`/receipts/${item.deductionId}`}>{t('viewReceipt')}</Link>
                </span>
                <strong>{money(item.amountMinor, item.currencyCode, locale)}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppFrame>
  );
}
