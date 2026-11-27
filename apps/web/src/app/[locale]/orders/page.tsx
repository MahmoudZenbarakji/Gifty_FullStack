import type { OrderDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { MerchantAvatar } from '@/components/MerchantArt';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function OrdersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) {
    redirect({ href: '/login?next=/orders', locale });
  }
  const t = await getTranslations('orders');
  const result = await apiGet<{ items: OrderDto[] }>('/orders');
  const items = result.data?.items ?? [];

  return (
    <AppFrame locale={locale} signedIn title={t('title')} switchPath="/orders" active="orders">
      <div className="gw-container gw-section gw-narrow">
        {items.length === 0 ? (
          <div className="gw-emptystate">
            <p>{t('empty')}</p>
            <Link className="gw-btn" href="/">
              {t('browse')}
            </Link>
          </div>
        ) : (
          <ul className="gw-rows">
            {items.map((order, index) => {
              const name = locale === 'ar' ? order.merchantNameAr : order.merchantNameEn;
              const tone = order.status === 'paid' ? 'ok' : order.status === 'pending_payment' ? 'wait' : 'bad';
              return (
                <li key={order.id} className="gw-enter" style={{ ['--i' as string]: Math.min(index, 8) }}>
                  <Link className="gw-row-link" href={`/orders/${order.id}`}>
                    <MerchantAvatar name={name} color={order.merchantBrandColor} seed={order.merchantId} />
                    <span className="gw-row-main">
                      <strong>{name}</strong>
                      <span className="gw-muted">
                        <span dir="ltr">{order.orderNumber}</span> · {dateTime(order.createdAt, locale)}
                      </span>
                    </span>
                    <span className="gw-row-side">
                      <strong>{money(order.amountMinor, order.currencyCode, locale)}</strong>
                      <span className={`gw-badge gw-badge--${tone}`}>{t(`statuses.${order.status}`)}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </AppFrame>
  );
}
