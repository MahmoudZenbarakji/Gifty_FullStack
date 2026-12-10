import type { CatalogCategoryDto, ListDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { MerchantCreateForm } from '@/components/MerchantCreateForm';
import { redirect } from '@/i18n/navigation';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function NewMerchantPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session || !can(session, 'admin:tenants:manage')) {
    redirect({ href: '/merchants', locale });
    return null;
  }
  const t = await getTranslations();
  const categories = await apiGet<ListDto<CatalogCategoryDto>>('/admin/categories');

  return (
    <AppFrame
      locale={locale}
      session={session}
      title={t('merchantForm.createTitle')}
      subtitle={t('merchantForm.createSubtitle')}
      switchPath="/merchants/new"
      active="merchants"
    >
      <SurfaceCard title={t('merchantForm.createTitle')} badge={{ label: 'Catalog', tone: 'info' }}>
        <MerchantCreateForm categories={categories.data?.items ?? []} />
      </SurfaceCard>
    </AppFrame>
  );
}
