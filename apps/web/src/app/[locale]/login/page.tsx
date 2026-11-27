import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { StarPattern } from '@/components/Icons';
import { LoginForm } from '@/components/LoginForm';
import { Link } from '@/i18n/navigation';
import { safeNextPath } from '@/lib/brand';
import { DEMO_PHONES, isLocalDemoEnv } from '@/lib/demo';
import { getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { locale } = await params;
  const { next } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations();
  const session = await getSession();
  const nextPath = safeNextPath(next);

  return (
    <AppFrame locale={locale} signedIn={Boolean(session)} switchPath="/login">
      <div className="gw-login">
        <aside className="gw-login-panel">
          <StarPattern id="login-pattern" />
          <div className="gw-login-copy gw-enter">
            <span className="gw-eyebrow">{t('home.heroEyebrow')}</span>
            <h2>{t('auth.panelTitle')}</h2>
            <p>{t('auth.panelBody')}</p>
            <ul className="gw-points">
              <li>{t('home.points.cash')}</li>
              <li>{t('home.points.instant')}</li>
              <li>{t('home.points.use')}</li>
            </ul>
          </div>
        </aside>
        <section className="gw-login-form gw-enter" style={{ ['--i' as string]: 1 }}>
          {session ? (
            <div className="gw-form">
              <h1>{t('auth.signedInTitle')}</h1>
              <Link className="gw-btn gw-btn--block" href={nextPath as '/'}>
                {t('auth.continue')}
              </Link>
            </div>
          ) : (
            <>
              <h1>{t('auth.title')}</h1>
              <p className="gw-lede">{t('auth.subtitle')}</p>
              <LoginForm locale={locale} nextPath={nextPath} demoPhones={isLocalDemoEnv() ? DEMO_PHONES : []} />
            </>
          )}
        </section>
      </div>
    </AppFrame>
  );
}
