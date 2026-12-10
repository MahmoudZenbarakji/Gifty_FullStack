import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { LoginForm } from '@/components/LoginForm';
import { RedeemPanel } from '@/components/RedeemPanel';
import { getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function PartnerHomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  const login = await getTranslations('login');
  const redeem = await getTranslations('redeem');

  return session ? (
    <AppFrame locale={locale} signedIn title={redeem('title')} subtitle={redeem('subtitle')} active="redeem">
      <SurfaceCard title={redeem('lookup')} className="gifty-wide">
        <RedeemPanel locale={locale} />
      </SurfaceCard>
    </AppFrame>
  ) : (
    <AppFrame locale={locale} signedIn={false} title={login('title')} subtitle={login('subtitle')}>
      <SurfaceCard title={login('submit')}>
        <LoginForm />
      </SurfaceCard>
    </AppFrame>
  );
}
