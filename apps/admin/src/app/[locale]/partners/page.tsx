import type { AdminPartnerDto, ListDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { Link, redirect } from '@/i18n/navigation';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function PartnersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
    return null;
  }
  const t = await getTranslations();
  const canManage = can(session, 'admin:tenants:manage');
  const partners = await apiGet<ListDto<AdminPartnerDto>>('/admin/partners');
  const items = partners.data?.items ?? [];
  const ar = locale === 'ar';

  return (
    <AppFrame
      locale={locale}
      session={session}
      title={t('partnersPage.title')}
      subtitle={t('partnersPage.subtitle')}
      switchPath="/partners"
      active="partners"
    >
      <div className="gifty-wide gifty-stack gifty-enter">
        {canManage ? (
          <p>
            <Link className="gifty-btn" href="/partners/new" data-testid="new-partner">
              {t('partnersPage.create')}
            </Link>
          </p>
        ) : (
          <p className="gifty-muted">{t('partnersPage.noManage')}</p>
        )}
        <SurfaceCard title={t('partnersPage.listTitle')}>
          {items.length === 0 ? (
            <p className="gifty-muted">{t('partnersPage.empty')}</p>
          ) : (
            <div className="gifty-table-wrap" data-testid="partners-table">
              <table className="gifty-table">
                <thead>
                  <tr>
                    <th>{t('partnersPage.columns.name')}</th>
                    <th>{t('partnersPage.columns.slug')}</th>
                    <th>{t('partnersPage.columns.commission')}</th>
                    <th>{t('partnersPage.columns.shops')}</th>
                    <th>{t('partnersPage.columns.staff')}</th>
                    <th>{t('partnersPage.columns.status')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {items.map((partner) => (
                    <tr key={partner.id}>
                      <td>{ar ? partner.displayNameAr : partner.displayNameEn}</td>
                      <td>
                        <code dir="ltr">{partner.slug}</code>
                      </td>
                      <td>{t('partnersPage.bps', { bps: partner.commissionBps })}</td>
                      <td>{partner.shopCount}</td>
                      <td>{partner.staffCount}</td>
                      <td>{t(`tenantStatuses.${partner.status}`)}</td>
                      <td>
                        <Link className="gifty-btn gifty-btn--secondary" href={`/partners/${partner.id}`}>
                          {t('partnersPage.open')}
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
