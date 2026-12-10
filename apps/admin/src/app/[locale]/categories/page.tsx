import type { CatalogCategoryDto, ListDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { CategoryManager } from '@/components/CategoryManager';
import { redirect } from '@/i18n/navigation';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function CategoriesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session || !can(session, 'admin:tenants:manage')) {
    redirect({ href: '/', locale });
    return null;
  }
  const t = await getTranslations();
  const categories = await apiGet<ListDto<CatalogCategoryDto>>('/admin/categories');

  return (
    <AppFrame
      locale={locale}
      session={session}
      title={t('categoriesPage.title')}
      subtitle={t('categoriesPage.subtitle')}
      switchPath="/categories"
      active="categories"
    >
      <SurfaceCard title={t('categoriesPage.listTitle')} badge={{ label: 'Catalog', tone: 'info' }}>
        <CategoryManager items={categories.data?.items ?? []} />
      </SurfaceCard>
    </AppFrame>
  );
}
