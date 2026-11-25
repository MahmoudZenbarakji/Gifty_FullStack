import { KeyValueList, SurfaceCard, SurfaceShell } from '@gifty/ui';
import { getTranslations } from 'next-intl/server';

export default async function AdminHomePage({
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
      surfaceTone="restricted"
      switchLocaleHref={`/${nextLocale}`}
      switchLocaleLabel={t('switchLocale')}
      title={t('title')}
      subtitle={t('subtitle')}
      footerNote={t('footer')}
    >
      <SurfaceCard
        title={t('cards.makerCheckerTitle')}
        badge={{ label: t('cards.makerCheckerBadge'), tone: 'restricted' }}
      >
        <p>{t('cards.makerCheckerBody')}</p>
      </SurfaceCard>

      <SurfaceCard
        title={t('cards.ledgerTitle')}
        badge={{ label: t('cards.ledgerBadge'), tone: 'ok' }}
      >
        <p>{t('cards.ledgerBody')}</p>
      </SurfaceCard>

      <SurfaceCard
        title={t('cards.runtimeTitle')}
        badge={{ label: t('cards.runtimeBadge'), tone: 'info' }}
      >
        <KeyValueList
          items={[
            { label: t('cards.realmLabel'), value: t('cards.realmValue') },
            { label: t('cards.ipLabel'), value: t('cards.ipValue') },
            { label: t('cards.hostingLabel'), value: t('cards.hostingValue') },
          ]}
        />
      </SurfaceCard>
    </SurfaceShell>
  );
}
