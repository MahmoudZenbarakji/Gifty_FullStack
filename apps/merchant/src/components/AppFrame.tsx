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
  active?: 'deduct' | 'transactions' | 'reports' | 'templates';
  children: ReactNode;
}) {
  const t = await getTranslations();
  const nextLocale = locale === 'ar' ? 'en' : 'ar';
  const session = signedIn ? await getSession() : null;
  const canReport = session !== null && session.role !== 'merchant_cashier';
  const canTemplates = session !== null && session.role === 'merchant_admin';

  const navLink = (
    key: 'deduct' | 'transactions' | 'reports' | 'templates',
    href: '/' | '/transactions' | '/reports' | '/templates',
  ) => (
    <Link className="gifty-nav-link" href={href} aria-current={active === key ? 'page' : undefined}>
      {t(`nav.${key}`)}
    </Link>
  );

  return (
    <SurfaceShell
      brandLabel={t('brand')}
      surfaceBadge={t('surfaceBadge')}
      surfaceTone="info"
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
            {navLink('deduct', '/')}
            {navLink('transactions', '/transactions')}
            {canTemplates ? navLink('templates', '/templates') : null}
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
