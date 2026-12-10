import type { AdminSettlementsReportDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { SettlementProposalForm } from '@/components/SettlementProposalForm';
import { redirect } from '@/i18n/navigation';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function NewSettlementPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session || !can(session, 'admin:settlements:request')) {
    redirect({ href: '/settlements', locale });
  }
  const t = await getTranslations();
  const subjects = await apiGet<AdminSettlementsReportDto>('/admin/reports/settlements');
  const options = [
    ...(subjects.data?.partners ?? []).map((p) => ({ kind: 'partner_cash' as const, id: p.subjectId, label: locale === 'ar' ? p.nameAr : p.nameEn })),
    ...(subjects.data?.merchants ?? []).map((m) => ({ kind: 'merchant_payout' as const, id: m.subjectId, label: locale === 'ar' ? m.nameAr : m.nameEn })),
  ];

  return (
    <AppFrame locale={locale} session={session} title={t('settlements.newTitle')} subtitle={t('settlements.newSubtitle')} switchPath="/settlements/new" active="settlements">
      <SurfaceCard title={t('settlements.proposal')} badge={{ label: 'Maker-Checker', tone: 'restricted' }}>
        <SettlementProposalForm subjects={options} locale={locale} />
      </SurfaceCard>
    </AppFrame>
  );
}
