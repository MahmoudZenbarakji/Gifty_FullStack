import { KeyValueList, SurfaceCard, SurfaceShell } from '@gifty/ui';
import { getTranslations } from 'next-intl/server';

export default async function CustomerHomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const t = await getTranslations();
  const nextLocale = locale === 'ar' ? 'en' : 'ar';

  return (
    <SurfaceShell
      brandLabel={t('brand')}
      surfaceBadge={t('surfaceBadge')}
      surfaceTone="ok"
      switchLocaleHref={`/${nextLocale}`}
      switchLocaleLabel={t('switchLocale')}
      title={t('title')}
      subtitle={t('subtitle')}
      footerNote={t('footer')}
    >
      <SurfaceCard
        title={t('cards.paymentsTitle')}
        badge={{ label: t('cards.paymentsBadge'), tone: 'stub' }}
      >
        <p>{t('cards.paymentsBody')}</p>
      </SurfaceCard>

      <SurfaceCard
        title={t('cards.securityTitle')}
        badge={{ label: t('cards.securityBadge'), tone: 'info' }}
      >
        <p>{t('cards.securityBody')}</p>
      </SurfaceCard>

      <SurfaceCard
        title={t('cards.runtimeTitle')}
        badge={{ label: t('cards.runtimeBadge'), tone: 'ok' }}
      >
        <KeyValueList
          items={[
            { label: t('cards.marketLabel'), value: t('cards.marketValue') },
            { label: t('cards.directionLabel'), value: t('cards.directionValue') },
            { label: t('cards.realmLabel'), value: t('cards.realmValue') },
          ]}
        />
      </SurfaceCard>
    </SurfaceShell>
  );
}
