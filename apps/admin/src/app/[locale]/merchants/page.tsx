import type { AdminMerchantDto, ListDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { Link, redirect } from '@/i18n/navigation';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function MerchantsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
    return null;
  }
  const t = await getTranslations();
  const canManage = can(session, 'admin:tenants:manage');
  const merchants = await apiGet<ListDto<AdminMerchantDto>>('/admin/merchants');
  const items = merchants.data?.items ?? [];
  const ar = locale === 'ar';

  return (
    <AppFrame
      locale={locale}
      session={session}
      title={t('merchantsPage.title')}
      subtitle={t('merchantsPage.subtitle')}
      switchPath="/merchants"
      active="merchants"
    >
      <div className="gifty-wide gifty-stack gifty-enter">
        {canManage ? (
          <p>
            <Link className="gifty-btn" href="/merchants/new" data-testid="new-merchant">
              {t('merchantsPage.create')}
            </Link>
          </p>
        ) : (
          <p className="gifty-muted">{t('merchantsPage.noManage')}</p>
        )}
        <SurfaceCard title={t('merchantsPage.listTitle')}>
          {items.length === 0 ? (
            <p className="gifty-muted">{t('merchantsPage.empty')}</p>
          ) : (
            <div className="gifty-table-wrap" data-testid="merchants-table">
              <table className="gifty-table">
                <thead>
                  <tr>
                    <th>{t('merchantsPage.columns.name')}</th>
                    <th>{t('merchantsPage.columns.slug')}</th>
                    <th>{t('merchantsPage.columns.category')}</th>
                    <th>{t('merchantsPage.columns.commission')}</th>
                    <th>{t('merchantsPage.columns.products')}</th>
                    <th>{t('merchantsPage.columns.status')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {items.map((merchant) => (
                    <tr key={merchant.id}>
                      <td>{ar ? merchant.displayNameAr : merchant.displayNameEn}</td>
                      <td>
                        <code dir="ltr">{merchant.slug}</code>
                      </td>
                      <td>{merchant.category ?? '—'}</td>
                      <td>{t('merchantsPage.bps', { bps: merchant.commissionBps })}</td>
                      <td>{merchant.productCount}</td>
                      <td>{t(`tenantStatuses.${merchant.status}`)}</td>
                      <td>
                        <Link className="gifty-btn gifty-btn--secondary" href={`/merchants/${merchant.id}`}>
                          {t('merchantsPage.open')}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SurfaceCard>
      </div>
    </AppFrame>
  );
}
