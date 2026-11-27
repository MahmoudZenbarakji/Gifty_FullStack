import { SurfaceShell } from '@gifty/ui';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { getSession } from '@/lib/server';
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
  const session = signedIn ? await getSession() : null;
  const canReport = session !== null && session.role !== 'partner_cashier';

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
            <Link className="gifty-locale-link" href="/">{t('nav.redeem')}</Link>
            <Link className="gifty-locale-link" href="/redemptions">{t('nav.redemptions')}</Link>
            {canReport ? <Link className="gifty-locale-link" href="/reports">{t('nav.reports')}</Link> : null}
            <LogoutButton />
          </>
        ) : null
      }
    >
      {children}
    </SurfaceShell>
  );
}
