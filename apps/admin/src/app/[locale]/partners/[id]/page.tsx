import type { AdminPartnerDetailDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { PartnerEditForm } from '@/components/PartnerEditForm';
import { StaffManager } from '@/components/StaffManager';
import { Link, redirect } from '@/i18n/navigation';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function PartnerDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
    return null;
  }
  const t = await getTranslations();
  const canManage = can(session, 'admin:tenants:manage');
  const partnerResult = await apiGet<AdminPartnerDetailDto>(`/admin/partners/${id}`);
  const partner = partnerResult.data;
  if (!partner) {
    redirect({ href: '/partners', locale });
    return null;
  }

  return (
    <AppFrame
      locale={locale}
      session={session}
      title={locale === 'ar' ? partner.displayNameAr : partner.displayNameEn}
      subtitle={t('partnerForm.editSubtitle')}
      switchPath={`/partners/${id}`}
      active="partners"
    >
      <div className="gifty-wide gifty-stack gifty-enter">
        <p>
          <Link className="gifty-btn gifty-btn--secondary" href="/partners">
            {t('partnerForm.back')}
          </Link>
        </p>
        <SurfaceCard title={t('partnerForm.editTitle')} badge={{ label: partner.slug, tone: 'info' }}>
          <PartnerEditForm partner={partner} canManage={canManage} />
        </SurfaceCard>
        <SurfaceCard title={t('partnerForm.shopsTitle')}>
          {partner.shops.length === 0 ? (
            <p className="gifty-muted">{t('partnerForm.shopsEmpty')}</p>
          ) : (
            <ul className="gifty-stack" style={{ margin: 0, paddingInlineStart: '1.1rem' }}>
              {partner.shops.map((shop) => (
                <li key={shop.id}>
                  <strong>{locale === 'ar' ? shop.nameAr : shop.nameEn}</strong>
                  {' · '}
                  <code dir="ltr">{shop.code}</code>
                  {' · '}
                  {shop.city}
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>
        <SurfaceCard title={t('staffForm.title')} badge={{ label: String(partner.staff.length), tone: 'ok' }}>
          <StaffManager
            kind="partner"
            tenantId={partner.id}
            staff={partner.staff}
            shops={partner.shops}
            canManage={canManage}
            locale={locale}
          />
        </SurfaceCard>
      </div>
    </AppFrame>
  );
}
