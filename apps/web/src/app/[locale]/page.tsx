import type { MerchantDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { BuyForm } from '@/components/BuyForm';
import { LoginForm } from '@/components/LoginForm';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function CustomerHomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('home');
  const [session, catalog] = await Promise.all([getSession(), apiGet<{ items: MerchantDto[] }>('/catalog/merchants')]);
  const merchants = catalog.data?.items ?? [];

  return (
    <AppFrame locale={locale} signedIn={Boolean(session)} title={t('title')} subtitle={t('subtitle')}>
      {!session ? (
        <SurfaceCard title={t('signedOutTitle')}>
          <LoginForm locale={locale} />
        </SurfaceCard>
      ) : null}
      {merchants.length === 0 ? (
        <SurfaceCard title={t('catalogTitle')}>
          <p>{t('empty')}</p>
        </SurfaceCard>
      ) : (
        merchants.flatMap((merchant) =>
          merchant.products.map((product) => (
            <SurfaceCard
              key={product.id}
              title={locale === 'ar' ? product.nameAr : product.nameEn}
              badge={{ label: locale === 'ar' ? merchant.displayNameAr : merchant.displayNameEn, tone: 'info' }}
            >
              <div className="gifty-stack">
                <p>{(locale === 'ar' ? product.descriptionAr : product.descriptionEn) ?? ''}</p>
                <BuyForm product={product} locale={locale} signedIn={Boolean(session)} />
              </div>
            </SurfaceCard>
          )),
        )
      )}
    </AppFrame>
  );
}
