import type { ApprovalListDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { ApprovalTable } from '@/components/ApprovalTable';
import { Link, redirect } from '@/i18n/navigation';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

const FILTERS = ['pending', 'approved', 'rejected', 'cancelled', 'all'] as const;

export default async function ApprovalsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
  }
  const { status: rawStatus } = await searchParams;
  const status = FILTERS.find((f) => f === rawStatus) ?? 'pending';
  const t = await getTranslations();
  const result = await apiGet<ApprovalListDto>(`/admin/approvals?status=${status}`);

  return (
    <AppFrame locale={locale} session={session} title={t('approvals.title')} subtitle={t('approvals.subtitle')} switchPath="/approvals" active="approvals">
      <div className="gifty-wide gifty-stack">
        <div className="gifty-chips" role="group">
          {FILTERS.map((filter) => (
            <Link
              key={filter}
              className="gifty-chip"
              aria-pressed={filter === status}
              href={{ pathname: '/approvals', query: { status: filter } }}
            >
              {t(`approvals.filters.${filter}`)}
            </Link>
          ))}
        </div>
        {result.data && result.data.items.length > 0 ? (
          <ApprovalTable items={result.data.items} locale={locale} viewerId={session!.id} />
        ) : (
          <p className="gifty-alert gifty-alert--info">{t('approvals.empty')}</p>
        )}
      </div>
    </AppFrame>
  );
}
