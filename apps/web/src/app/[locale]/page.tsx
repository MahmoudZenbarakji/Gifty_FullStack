import type { CatalogCategoryDto, MerchantDto, PartnerShopDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { Catalog, type CatalogItem } from '@/components/Catalog';
import { ArrowIcon, StarPattern } from '@/components/Icons';
import { GiftCardArt } from '@/components/MerchantArt';
import { Link } from '@/i18n/navigation';
import { money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

function lowestAmountMinor(merchant: MerchantDto): bigint | null {
  const amounts = merchant.products.flatMap((product) => [
    ...product.fixedAmountsMinor.map((value) => BigInt(value)),
    ...(product.allowCustomAmount ? [BigInt(product.minAmountMinor)] : []),
  ]);
  return amounts.length ? amounts.reduce((a, b) => (a < b ? a : b)) : null;
}

export default async function CustomerHomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const [session, catalog, categories, shops] = await Promise.all([
    getSession(),
    apiGet<{ items: MerchantDto[] }>('/catalog/merchants'),
    apiGet<{ items: CatalogCategoryDto[] }>('/catalog/categories'),
    apiGet<{ items: PartnerShopDto[] }>('/catalog/partner-shops'),
  ]);
  const merchants = catalog.data?.items ?? [];
  const shopList = shops.data?.items ?? [];
  const ar = locale === 'ar';
  const categoryLabels = (categories.data?.items ?? []).map((category) => ({
    slug: category.slug,
    label: ar ? category.nameAr : category.nameEn,
  }));

  const items: CatalogItem[] = merchants.map((merchant) => {
    const lowest = lowestAmountMinor(merchant);
    const first = merchant.products[0];
    return {
      slug: merchant.slug,
      name: ar ? merchant.displayNameAr : merchant.displayNameEn,
      category: merchant.category,
      color: merchant.brandColor,
      productCount: merchant.products.length,
      fromLabel: lowest === null ? '' : money(lowest.toString(), merchant.currencyCode, locale),
      blurb: first ? ((ar ? first.descriptionAr : first.descriptionEn) ?? (ar ? first.nameAr : first.nameEn)) : '',
    };
  });

  const hero = (
    <section className="gw-hero">
      <StarPattern id="hero-pattern" />
      <div className="gw-hero-inner">
        <div className="gw-hero-copy">
          <span className="gw-eyebrow gw-enter">{t('home.heroEyebrow')}</span>
          <h1 className="gw-enter" style={{ ['--i' as string]: 1 }}>
            {t('home.title')}
          </h1>
          <p className="gw-enter" style={{ ['--i' as string]: 2 }}>
            {t('home.subtitle')}
          </p>
          <div className="gw-hero-actions gw-enter" style={{ ['--i' as string]: 3 }}>
            <a className="gw-btn gw-btn--gold" href="#catalog">
              {t('home.ctaBrowse')}
              <ArrowIcon />
            </a>
            {session ? (
              <Link className="gw-btn gw-btn--outline" href="/cards">
                {t('home.ctaCards')}
              </Link>
            ) : (
              <Link className="gw-btn gw-btn--outline" href="/login">
                {t('home.ctaSignIn')}
              </Link>
            )}
          </div>
          <ul className="gw-points gw-enter" style={{ ['--i' as string]: 4 }}>
            <li>{t('home.points.cash')}</li>
            <li>{t('home.points.instant')}</li>
            <li>{t('home.points.use')}</li>
          </ul>
        </div>
        <div className="gw-hero-art" aria-hidden="true">
          <div className="gw-hero-card gw-hero-card--back">
            <GiftCardArt merchantName={ar ? 'ياسمين للحلويات' : 'Yasmin Sweets'} color="#C2416B" seed="hero-b" amount="25,000" tilt />
          </div>
          <div className="gw-hero-card gw-hero-card--front">
            <GiftCardArt
              merchantName={ar ? 'مقهى ديمو' : 'Demo Café'}
              color="#0E7C86"
              seed="hero-a"
              amount={t('home.heroCardAmount')}
              caption={t('home.heroCardCaption')}
              footnote="DEMK ···· 4444"
              tilt
            />
          </div>
        </div>
      </div>
    </section>
  );

  return (
    <AppFrame locale={locale} signedIn={Boolean(session)} hero={hero} active="home">
      <section id="catalog" className="gw-section gw-container">
        <div className="gw-section-head gw-enter">
          <h2>{t('home.catalogTitle')}</h2>
          <p>{t('home.catalogSubtitle')}</p>
        </div>
        {items.length === 0 ? (
          <p className="gw-empty">{t('home.empty')}</p>
        ) : (
          <Catalog items={items} categories={categoryLabels} />
        )}
      </section>

      <section className="gw-how">
        <div className="gw-container">
          <h2>{t('home.howTitle')}</h2>
          <ol className="gw-steps">
            {(['choose', 'pay', 'enjoy'] as const).map((step, index) => (
              <li key={step}>
                <span className="gw-step-num">{index + 1}</span>
                <h3>{t(`home.steps.${step}.title`)}</h3>
                <p>{t(`home.steps.${step}.body`)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {shopList.length > 0 ? (
        <section className="gw-section gw-container">
          <div className="gw-section-head">
            <h2>{t('home.shopsTitle')}</h2>
            <p>{t('home.shopsSubtitle')}</p>
          </div>
          <ul className="gw-shops">
            {shopList.slice(0, 6).map((shop) => (
              <li key={shop.id}>
                <strong>{ar ? shop.nameAr : shop.nameEn}</strong>
                <span>{ar ? shop.partnerNameAr : shop.partnerNameEn}</span>
                <span className="gw-shop-city">{[shop.city, shop.openingHours].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </AppFrame>
  );
}
