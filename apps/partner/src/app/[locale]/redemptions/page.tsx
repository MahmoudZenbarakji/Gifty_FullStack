import type { RedemptionListDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function RedemptionsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) {
    redirect({ href: '/', locale });
  }
  const t = await getTranslations('redemptions');
  const result = await apiGet<RedemptionListDto>('/partner/redemptions');
  const data = result.data;

  return (
    <AppFrame locale={locale} signedIn title={t('title')} subtitle={t('subtitle')} switchPath="/redemptions" active="redemptions">
      <div className="gifty-wide">
        {data ? (
          <p>
            <span className="gifty-muted">{t('total')}</span>{' '}
            <strong className="gifty-amount">{money(data.todayTotalMinor, data.currencyCode, locale)}</strong>
          </p>
        ) : null}
        {!data || data.items.length === 0 ? (
          <p className="gifty-alert gifty-alert--info">{t('empty')}</p>
        ) : (
          <ul className="gifty-list">
            {data.items.map((item) => (
              <li key={item.paymentCodeId} className="gifty-list-item">
                <span>
                  <strong>{item.orderNumber}</strong>
                  <br />
                  <span className="gifty-muted">{dateTime(item.redeemedAt, locale)}</span>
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
