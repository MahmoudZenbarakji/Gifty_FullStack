import { SurfaceShell } from '@gifty/ui';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { LogoutButton } from './LogoutButton';

export async function AppFrame({
  locale,
  signedIn,
  title,
  subtitle,
  switchPath = '',
  children,
}: {
  locale: string;
  signedIn: boolean;
  title: string;
  subtitle: string;
  switchPath?: string;
  children: ReactNode;
}) {
  const t = await getTranslations();
  const nextLocale = locale === 'ar' ? 'en' : 'ar';

  return (
    <SurfaceShell
      brandLabel={t('brand')}
      surfaceBadge={t('surfaceBadge')}
      surfaceTone="ok"
      switchLocaleHref={`/${nextLocale}${switchPath}`}
      switchLocaleLabel={t('switchLocale')}
      title={title}
      subtitle={subtitle}
      footerNote={t('footer')}
      footerMeta={t('footerMeta')}
      nav={
        signedIn ? (
          <>
            <Link className="gifty-locale-link" href="/">{t('nav.home')}</Link>
            <Link className="gifty-locale-link" href="/orders">{t('nav.orders')}</Link>
            <Link className="gifty-locale-link" href="/cards">{t('nav.cards')}</Link>
            <LogoutButton />
          </>
        ) : null
      }
    >
      {children}
    </SurfaceShell>
  );
}
