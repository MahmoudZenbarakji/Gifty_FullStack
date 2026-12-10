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
  active,
  children,
}: {
  locale: string;
  signedIn: boolean;
  title: string;
  subtitle: string;
  switchPath?: string;
  active?: 'redeem' | 'redemptions' | 'reports';
  children: ReactNode;
}) {
  const t = await getTranslations();
  const nextLocale = locale === 'ar' ? 'en' : 'ar';
  const session = signedIn ? await getSession() : null;
  const canReport = session !== null && session.role !== 'partner_cashier';

  const navLink = (key: 'redeem' | 'redemptions' | 'reports', href: '/' | '/redemptions' | '/reports') => (
    <Link className="gifty-nav-link" href={href} aria-current={active === key ? 'page' : undefined}>
      {t(`nav.${key}`)}
    </Link>
  );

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
      variant={signedIn ? 'workspace' : 'auth'}
      nav={
        signedIn ? (
          <>
            {navLink('redeem', '/')}
            {navLink('redemptions', '/redemptions')}
            {canReport ? navLink('reports', '/reports') : null}
            <LogoutButton />
          </>
        ) : null
      }
    >
      {children}
    </SurfaceShell>
  );
}
