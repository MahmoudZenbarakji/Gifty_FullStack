import type { AdminCustomerDto, ListDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function CustomersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
  }
  const { q } = await searchParams;
  const query = (q ?? '').trim().slice(0, 64);
  const t = await getTranslations();
  const result = await apiGet<ListDto<AdminCustomerDto>>(
    query ? `/admin/customers?q=${encodeURIComponent(query)}` : '/admin/customers',
  );

  return (
    <AppFrame locale={locale} session={session} title={t('customers.title')} subtitle={t('customers.subtitle')} switchPath="/customers" active="customers">
      <div className="gifty-wide gifty-stack">
        <form className="gifty-row" method="get" role="search">
          <input
            className="gifty-input"
            name="q"
            defaultValue={query}
            placeholder={t('customers.searchPlaceholder')}
            aria-label={t('customers.searchPlaceholder')}
          />
          <button className="gifty-btn" type="submit">
            {t('customers.search')}
          </button>
        </form>
        {result.data && result.data.items.length > 0 ? (
          <div className="gifty-table-wrap">
            <table className="gifty-table" data-testid="customers-table">
              <thead>
                <tr>
                  <th>{t('customers.columns.name')}</th>
                  <th>{t('customers.columns.phone')}</th>
                  <th>{t('customers.columns.email')}</th>
                  <th>{t('customers.columns.cards')}</th>
                  <th>{t('customers.columns.orders')}</th>
                  <th>{t('customers.columns.joined')}</th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((c) => (
                  <tr key={c.id}>
                    <td>{c.displayName ?? '—'}</td>
                    <td dir="ltr">{c.maskedPhone ?? '—'}</td>
                    <td dir="ltr">{c.maskedEmail ?? '—'}</td>
                    <td>
                      <Link href={{ pathname: '/cards', query: { ownerId: c.id } }}>{c.cardsCount}</Link>
                    </td>
                    <td>
                      <Link href={{ pathname: '/orders', query: { customerId: c.id } }}>{c.ordersCount}</Link>
                    </td>
                    <td>{dateTime(c.createdAt, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="gifty-alert gifty-alert--info">{t('customers.empty')}</p>
        )}
      </div>
    </AppFrame>
  );
}
