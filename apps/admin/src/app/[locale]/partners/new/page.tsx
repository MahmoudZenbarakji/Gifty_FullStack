import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { PartnerCreateForm } from '@/components/PartnerCreateForm';
import { Link, redirect } from '@/i18n/navigation';
import { can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function NewPartnerPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
    return null;
  }
  if (!can(session, 'admin:tenants:manage')) {
    redirect({ href: '/partners', locale });
    return null;
  }
  const t = await getTranslations();

  return (
    <AppFrame
      locale={locale}
      session={session}
      title={t('partnerForm.createTitle')}
      subtitle={t('partnerForm.createSubtitle')}
      switchPath="/partners/new"
      active="partners"
    >
      <div className="gifty-wide gifty-stack gifty-enter">
        <p>
          <Link className="gifty-btn gifty-btn--secondary" href="/partners">
            {t('partnerForm.back')}
          </Link>
        </p>
        <SurfaceCard title={t('partnerForm.createTitle')}>
          <PartnerCreateForm />
        </SurfaceCard>
      </div>
    </AppFrame>
  );
}
