import type { OrderDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function OrdersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) {
    redirect({ href: '/', locale });
  }
  const t = await getTranslations('orders');
  const result = await apiGet<{ items: OrderDto[] }>('/orders');
  const items = result.data?.items ?? [];

  return (
    <AppFrame locale={locale} signedIn title={t('title')} subtitle="" switchPath="/orders">
      <div className="gifty-wide">
        {items.length === 0 ? (
          <p className="gifty-alert gifty-alert--info">{t('empty')}</p>
        ) : (
          <ul className="gifty-list">
            {items.map((order) => (
              <li key={order.id}>
                <Link className="gifty-list-item" href={`/orders/${order.id}`}>
                  <span>
                    <strong>{locale === 'ar' ? order.merchantNameAr : order.merchantNameEn}</strong>
                    <br />
                    <span className="gifty-muted">{order.orderNumber} · {dateTime(order.createdAt, locale)}</span>
                  </span>
                  <span>
                    <strong>{money(order.amountMinor, order.currencyCode, locale)}</strong>
                    <br />
                    <span className={`gifty-badge gifty-badge--${order.status === 'paid' ? 'ok' : order.status === 'pending_payment' ? 'stub' : 'restricted'}`}>
                      {t(`statuses.${order.status}`)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppFrame>
  );
}
