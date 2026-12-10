import type { CatalogCategoryDto, MerchantDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { BuyForm } from '@/components/BuyForm';
import { CheckIcon } from '@/components/Icons';
import { MerchantCover } from '@/components/MerchantArt';
import { Link } from '@/i18n/navigation';
import { brandVars } from '@/lib/brand';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function MerchantPage({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const [session, catalog, categories] = await Promise.all([
    getSession(),
    apiGet<{ items: MerchantDto[] }>('/catalog/merchants'),
    apiGet<{ items: CatalogCategoryDto[] }>('/catalog/categories'),
  ]);
  const merchant = catalog.data?.items.find((item) => item.slug === slug);
  const ar = locale === 'ar';
  const signedIn = Boolean(session);

  if (!merchant) {
    return (
      <AppFrame locale={locale} signedIn={signedIn} title={t('merchant.notFound')} switchPath={`/merchants/${slug}`}>
        <div className="gw-container gw-section">
          <Link className="gw-btn" href="/">
            {t('merchant.back')}
          </Link>
        </div>
      </AppFrame>
    );
  }

  const name = ar ? merchant.displayNameAr : merchant.displayNameEn;
  const categoryRow = merchant.category
    ? categories.data?.items.find((item) => item.slug === merchant.category)
    : undefined;
  const category = categoryRow ? (ar ? categoryRow.nameAr : categoryRow.nameEn) : merchant.category;

  const hero = (
    <section className="gw-merchant-hero" style={brandVars(merchant.brandColor, merchant.slug)}>
      <MerchantCover name={name} color={merchant.brandColor} seed={`hero-${merchant.slug}`} className="gw-merchant-hero-art" />
      <div className="gw-container gw-merchant-hero-inner gw-enter">
        <Link className="gw-backlink" href="/">
          {t('merchant.back')}
        </Link>
        {category ? <span className="gw-eyebrow">{category}</span> : null}
        <h1>{name}</h1>
      </div>
    </section>
  );

  return (
    <AppFrame locale={locale} signedIn={signedIn} hero={hero} switchPath={`/merchants/${slug}`}>
      <div className="gw-container gw-section gw-merchant-layout" style={brandVars(merchant.brandColor, merchant.slug)}>
        <div className="gw-merchant-products">
          <h2>{t('merchant.products')}</h2>
          {merchant.products.length === 0 ? <p className="gw-empty">{t('merchant.noProducts')}</p> : null}
          {merchant.products.map((product, index) => (
            <article key={product.id} className="gw-product gw-enter" style={{ ['--i' as string]: index }}>
              <header>
                <h3>{ar ? product.nameAr : product.nameEn}</h3>
                <p>{(ar ? product.descriptionAr : product.descriptionEn) ?? ''}</p>
              </header>
              <BuyForm product={product} locale={locale} signedIn={signedIn} nextPath={`/merchants/${merchant.slug}`} />
            </article>
          ))}
        </div>
        <aside className="gw-perks">
          <ul>
            {(['redeem', 'safe', 'year'] as const).map((perk) => (
              <li key={perk}>
                <span className="gw-perk-icon">
                  <CheckIcon />
                </span>
                {t(`merchant.perks.${perk}`)}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </AppFrame>
  );
}
