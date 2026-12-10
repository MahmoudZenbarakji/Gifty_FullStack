import { SurfaceShell } from '@gifty/ui';
import type { AdminProfileDto } from '@gifty/contracts';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { LogoutButton } from './LogoutButton';

type AdminNavKey =
  | 'overview'
  | 'merchants'
  | 'partners'
  | 'categories'
  | 'approvals'
  | 'cards'
  | 'customers'
  | 'orders'
  | 'settlements'
  | 'audit';

export async function AppFrame({
  locale,
  session,
  title,
  subtitle,
  switchPath = '',
  active,
  children,
}: {
  locale: string;
  session: AdminProfileDto | null;
  title: string;
  subtitle: string;
  switchPath?: string;
  active?: AdminNavKey;
  children: ReactNode;
}) {
  const t = await getTranslations();
  const nextLocale = locale === 'ar' ? 'en' : 'ar';
  const canManageCatalog = Boolean(session?.permissions.includes('admin:tenants:manage'));

  const navLink = (key: AdminNavKey, href: string) => (
    <Link className="gifty-nav-link" href={href} aria-current={active === key ? 'page' : undefined}>
      {t(`nav.${key}`)}
    </Link>
  );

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
      variant={session ? 'workspace' : 'auth'}
      nav={
        session ? (
          <nav className="gifty-subnav" aria-label="admin">
            {navLink('overview', '/')}
            {canManageCatalog || session.permissions.includes('admin:dashboard:read')
              ? navLink('merchants', '/merchants')
              : null}
            {canManageCatalog || session.permissions.includes('admin:dashboard:read')
              ? navLink('partners', '/partners')
              : null}
            {canManageCatalog ? navLink('categories', '/categories') : null}
            {navLink('approvals', '/approvals')}
            {navLink('cards', '/cards')}
            {navLink('customers', '/customers')}
            {navLink('orders', '/orders')}
            {session.permissions.includes('admin:settlements:read') ? navLink('settlements', '/settlements') : null}
            {session.permissions.includes('admin:audit:read') ? navLink('audit', '/audit') : null}
            <span className="gifty-session-chip" data-testid="signed-in-as">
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
