import type { MerchantProductsListDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { redirect } from '@/i18n/navigation';
import { AppFrame } from '@/components/AppFrame';
import { ExceptionIssuePanel } from '@/components/ExceptionIssuePanel';
import { TemplateManager } from '@/components/TemplateManager';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function TemplatesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session || session.role !== 'merchant_admin') {
    redirect({ href: '/', locale });
  }

  const t = await getTranslations('templates');
  const products = await apiGet<MerchantProductsListDto>('/merchant/products');
  const data = products.ok && products.data ? products.data : null;
  const categoryLabel =
    data?.category == null
      ? null
      : locale === 'ar'
        ? data.category.nameAr
        : data.category.nameEn;

  return (
    <AppFrame
      locale={locale}
      signedIn
      title={t('title')}
      subtitle={t('subtitle')}
      switchPath="/templates"
      active="templates"
    >
      <div className="gifty-stack gifty-wide">
        <SurfaceCard title={t('categoryTitle')}>
          {categoryLabel ? (
            <p data-testid="merchant-category">
              {t('categoryBound', { name: categoryLabel, slug: data?.category?.slug ?? '' })}
            </p>
          ) : (
            <p className="gifty-alert gifty-alert--error" role="status" data-testid="merchant-category-missing">
              {t('categoryMissing')}
            </p>
          )}
          <p className="gifty-muted">{t('categoryHint')}</p>
        </SurfaceCard>

        <SurfaceCard title={t('listTitle')}>
          {data ? (
            <TemplateManager
              products={data.items}
              currencyCode={data.currencyCode}
              locale={locale}
              canManage
            />
          ) : (
            <p className="gifty-alert gifty-alert--error" role="alert">
              {t('loadFailed')}
            </p>
          )}
        </SurfaceCard>

        <SurfaceCard title={t('exception.title')}>
          {data ? (
            <ExceptionIssuePanel
              products={data.items}
              currencyCode={data.currencyCode}
              locale={locale}
              categorySlug={data.category?.slug ?? null}
            />
          ) : null}
        </SurfaceCard>
      </div>
    </AppFrame>
  );
}
