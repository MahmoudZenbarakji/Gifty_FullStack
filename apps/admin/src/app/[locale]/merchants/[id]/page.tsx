import type { AdminMerchantDetailDto, CatalogCategoryDto, ListDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { MerchantEditForm } from '@/components/MerchantEditForm';
import { ProductManager } from '@/components/ProductManager';
import { StaffManager } from '@/components/StaffManager';
import { Link, redirect } from '@/i18n/navigation';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function MerchantDetailPage({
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
  const [merchantResult, categories] = await Promise.all([
    apiGet<AdminMerchantDetailDto>(`/admin/merchants/${id}`),
    apiGet<ListDto<CatalogCategoryDto>>('/admin/categories'),
  ]);
  const merchant = merchantResult.data;
  if (!merchant) {
    redirect({ href: '/merchants', locale });
    return null;
  }

  return (
    <AppFrame
      locale={locale}
      session={session}
      title={locale === 'ar' ? merchant.displayNameAr : merchant.displayNameEn}
      subtitle={t('merchantForm.editSubtitle')}
      switchPath={`/merchants/${id}`}
      active="merchants"
    >
      <div className="gifty-wide gifty-stack gifty-enter">
        <p>
          <Link className="gifty-btn gifty-btn--secondary" href="/merchants">
            {t('merchantForm.back')}
          </Link>
        </p>
        <SurfaceCard title={t('merchantForm.editTitle')} badge={{ label: merchant.slug, tone: 'info' }}>
          <MerchantEditForm merchant={merchant} categories={categories.data?.items ?? []} canManage={canManage} />
        </SurfaceCard>
        <SurfaceCard title={t('merchantForm.branchesTitle')}>
          {merchant.branches.length === 0 ? (
            <p className="gifty-muted">{t('merchantForm.branchesEmpty')}</p>
          ) : (
            <ul className="gifty-stack" style={{ margin: 0, paddingInlineStart: '1.1rem' }}>
              {merchant.branches.map((branch) => (
                <li key={branch.id}>
                  <strong>{locale === 'ar' ? branch.nameAr : branch.nameEn}</strong>
                  {' · '}
                  <code dir="ltr">{branch.code}</code>
                  {' · '}
                  {branch.city}
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>
        <SurfaceCard title={t('merchantForm.productsTitle')} badge={{ label: String(merchant.products.length), tone: 'ok' }}>
          <ProductManager
            merchantId={merchant.id}
            products={merchant.products}
            canManage={canManage}
            locale={locale}
          />
        </SurfaceCard>
        <SurfaceCard title={t('staffForm.title')} badge={{ label: String(merchant.staff.length), tone: 'ok' }}>
          <StaffManager
            kind="merchant"
            tenantId={merchant.id}
            staff={merchant.staff}
            branches={merchant.branches}
            canManage={canManage}
            locale={locale}
          />
        </SurfaceCard>
      </div>
    </AppFrame>
  );
}
