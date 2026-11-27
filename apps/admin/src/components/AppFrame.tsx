import { SurfaceShell } from '@gifty/ui';
import type { AdminProfileDto } from '@gifty/contracts';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { LogoutButton } from './LogoutButton';

export async function AppFrame({
  locale,
  session,
  title,
  subtitle,
  switchPath = '',
  children,
}: {
  locale: string;
  session: AdminProfileDto | null;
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
      surfaceTone="restricted"
      switchLocaleHref={`/${nextLocale}${switchPath}`}
      switchLocaleLabel={t('switchLocale')}
      title={title}
      subtitle={subtitle}
      footerNote={t('footer')}
      footerMeta={t('footerMeta')}
      nav={
        session ? (
          <nav className="gifty-subnav" aria-label="admin">
            <Link className="gifty-locale-link" href="/">{t('nav.overview')}</Link>
            <Link className="gifty-locale-link" href="/approvals">{t('nav.approvals')}</Link>
            <Link className="gifty-locale-link" href="/cards">{t('nav.cards')}</Link>
            <Link className="gifty-locale-link" href="/customers">{t('nav.customers')}</Link>
            <Link className="gifty-locale-link" href="/orders">{t('nav.orders')}</Link>
            {session.permissions.includes('admin:settlements:read') ? (
              <Link className="gifty-locale-link" href="/settlements">{t('nav.settlements')}</Link>
            ) : null}
            {session.permissions.includes('admin:audit:read') ? (
              <Link className="gifty-locale-link" href="/audit">{t('nav.audit')}</Link>
            ) : null}
            <span className="gifty-muted" data-testid="signed-in-as">
              {t('nav.signedInAs', {
                name: session.displayName ?? session.email ?? '',
                role: t.has(`roles.${session.role}`) ? t(`roles.${session.role}`) : session.role,
              })}
            </span>
            <LogoutButton />
          </nav>
        ) : null
      }
    >
      {children}
    </SurfaceShell>
  );
}
