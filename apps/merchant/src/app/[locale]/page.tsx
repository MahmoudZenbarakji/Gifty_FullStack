import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { DeductPanel } from '@/components/DeductPanel';
import { LoginForm } from '@/components/LoginForm';
import { getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function MerchantHomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  const login = await getTranslations('login');
  const deduct = await getTranslations('deduct');
  const pick = (ar?: string | null, en?: string | null) => (locale === 'ar' ? ar : en) ?? '';

  return session ? (
    <AppFrame locale={locale} signedIn title={deduct('title')} subtitle={deduct('subtitle')} active="deduct">
      <SurfaceCard title={deduct('lookup')} className="gifty-wide">
        <p className="gifty-scope-line" data-testid="staff-scope">
          {session.displayName} · {pick(session.merchantNameAr, session.merchantNameEn)}
          {session.branchId ? ` · ${pick(session.branchNameAr, session.branchNameEn)}` : ` · ${deduct('allBranches')}`}
        </p>
        <DeductPanel locale={locale} fixedBranchId={session.branchId ?? null} />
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
