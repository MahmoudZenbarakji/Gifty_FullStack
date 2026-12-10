import type { AdminOrderDto, ListDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

const STATUSES = ['pending_payment', 'paid', 'cancelled', 'expired', 'voided'] as const;
const UUID = /^[0-9a-f-]{36}$/i;

export default async function OrdersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string; customerId?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
  }
  const sp = await searchParams;
  const status = STATUSES.find((s) => s === sp.status);
  const customerId = sp.customerId && UUID.test(sp.customerId) ? sp.customerId : undefined;
  const query = new URLSearchParams();
  if (status) query.set('status', status);
  if (customerId) query.set('customerId', customerId);
  const t = await getTranslations();
  const result = await apiGet<ListDto<AdminOrderDto>>(`/admin/orders${query.size ? `?${query}` : ''}`);
  const pick = (ar: string, en: string) => (locale === 'ar' ? ar : en);

  return (
    <AppFrame locale={locale} session={session} title={t('orders.title')} subtitle={t('orders.subtitle')} switchPath="/orders" active="orders">
      <div className="gifty-wide gifty-stack">
        <div className="gifty-chips" role="group">
          <Link className="gifty-chip" aria-pressed={!status} href={{ pathname: '/orders', query: customerId ? { customerId } : {} }}>
            {t('orders.all')}
          </Link>
          {STATUSES.map((s) => (
            <Link
              key={s}
              className="gifty-chip"
              aria-pressed={s === status}
              href={{ pathname: '/orders', query: customerId ? { status: s, customerId } : { status: s } }}
            >
              {t(`orderStatuses.${s}`)}
            </Link>
          ))}
        </div>
        {result.data && result.data.items.length > 0 ? (
          <div className="gifty-table-wrap">
            <table className="gifty-table" data-testid="orders-table">
              <thead>
                <tr>
                  <th>{t('orders.columns.number')}</th>
                  <th>{t('orders.columns.created')}</th>
                  <th>{t('orders.columns.merchant')}</th>
                  <th>{t('orders.columns.customer')}</th>
                  <th>{t('orders.columns.amount')}</th>
                  <th>{t('orders.columns.method')}</th>
                  <th>{t('orders.columns.status')}</th>
                  <th>{t('orders.columns.card')}</th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((o) => (
                  <tr key={o.id}>
                    <td dir="ltr">{o.orderNumber}</td>
                    <td>{dateTime(o.createdAt, locale)}</td>
                    <td>{pick(o.merchantNameAr, o.merchantNameEn)}</td>
                    <td>{o.customerMaskedName}</td>
                    <td>{money(o.amountMinor, o.currencyCode, locale)}</td>
                    <td>{t(`paymentMethods.${o.paymentMethod ?? 'none'}`)}</td>
                    <td>{t(`orderStatuses.${o.status}`)}</td>
                    <td>{o.cardId ? <Link href={`/cards/${o.cardId}`}>{t('orders.openCard')}</Link> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="gifty-alert gifty-alert--info">{t('orders.empty')}</p>
        )}
      </div>
    </AppFrame>
  );
}
