import { KeyValueList, SurfaceCard, SurfaceShell } from '@gifty/ui';
import { getTranslations } from 'next-intl/server';

export default async function MerchantHomePage({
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
      surfaceTone="info"
      switchLocaleHref={`/${nextLocale}`}
      switchLocaleLabel={t('switchLocale')}
      title={t('title')}
      subtitle={t('subtitle')}
      footerNote={t('footer')}
    >
      <SurfaceCard
        title={t('cards.deductTitle')}
        badge={{ label: t('cards.deductBadge'), tone: 'restricted' }}
      >
        <p>{t('cards.deductBody')}</p>
      </SurfaceCard>

      <SurfaceCard
        title={t('cards.rolesTitle')}
        badge={{ label: t('cards.rolesBadge'), tone: 'info' }}
      >
        <p>{t('cards.rolesBody')}</p>
      </SurfaceCard>

      <SurfaceCard
        title={t('cards.runtimeTitle')}
        badge={{ label: t('cards.runtimeBadge'), tone: 'ok' }}
      >
        <KeyValueList
          items={[
            { label: t('cards.realmLabel'), value: t('cards.realmValue') },
            { label: t('cards.totpLabel'), value: t('cards.totpValue') },
            { label: t('cards.idempotencyLabel'), value: t('cards.idempotencyValue') },
          ]}
        />
      </SurfaceCard>
    </SurfaceShell>
  );
}
