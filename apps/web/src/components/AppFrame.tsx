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
  hero,
  active,
  children,
}: {
  locale: string;
  signedIn: boolean;
  title?: string;
  subtitle?: string;
  switchPath?: string;
  hero?: ReactNode;
  active?: 'home' | 'orders' | 'cards';
  children: ReactNode;
}) {
  const t = await getTranslations();
  const nextLocale = locale === 'ar' ? 'en' : 'ar';
  const link = (key: 'home' | 'orders' | 'cards', href: '/' | '/orders' | '/cards') => (
    <Link className="gw-nav-link" href={href} aria-current={active === key ? 'page' : undefined}>
      {t(`nav.${key}`)}
    </Link>
  );

  return (
    <div className="gw-shell">
      <header className="gw-header">
        <div className="gw-header-inner">
          <Link className="gw-wordmark" href="/" aria-label={t('brand')}>
            <span className="gw-wordmark-dot" aria-hidden="true" />
            {t('brand')}
          </Link>
          <nav className="gw-nav" aria-label="Main">
            {link('home', '/')}
            {signedIn ? (
              <>
                {link('orders', '/orders')}
                {link('cards', '/cards')}
              </>
            ) : null}
          </nav>
          <div className="gw-header-actions">
            <a className="gw-pill-link" href={`/${nextLocale}${switchPath}`} hrefLang={nextLocale}>
              {t('switchLocale')}
            </a>
            {signedIn ? (
              <LogoutButton />
            ) : (
              <Link className="gw-pill-link gw-pill-link--solid" href="/login">
                {t('nav.login')}
              </Link>
            )}
          </div>
        </div>
      </header>

      {hero ?? (title ? (
        <section className="gw-pagehead">
          <div className="gw-container gw-enter">
            <h1>{title}</h1>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
        </section>
      ) : null)}

      <main className="gw-main">{children}</main>

      <footer className="gw-footer">
        <div className="gw-footer-inner">
          <span className="gw-footer-brand">{t('brand')}</span>
          <span>{t('footer')}</span>
          <span className="gw-footer-tag">{t('footerMeta')}</span>
        </div>
      </footer>
    </div>
  );
}
