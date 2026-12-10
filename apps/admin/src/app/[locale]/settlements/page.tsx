import type { SettlementListDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

const FILTERS = ['proposed', 'approved', 'settled', 'rejected', 'cancelled', 'all'] as const;
const TONE = { proposed: 'stub', approved: 'info', settled: 'ok', rejected: 'restricted', cancelled: 'info' } as const;

export default async function SettlementsPage({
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
  if (!can(session!, 'admin:settlements:read')) {
    redirect({ href: '/', locale });
  }
  const { status: rawStatus } = await searchParams;
  const status = FILTERS.find((f) => f === rawStatus) ?? 'proposed';
  const t = await getTranslations();
  const result = await apiGet<SettlementListDto>(`/admin/settlements${status === 'all' ? '' : `?status=${status}`}`);
  const actor = (a: { displayName: string | null; email: string | null; id: string } | null) =>
    a ? a.displayName ?? a.email ?? a.id : '—';

  return (
    <AppFrame locale={locale} session={session} title={t('settlements.title')} subtitle={t('settlements.subtitle')} switchPath="/settlements" active="settlements">
      <div className="gifty-wide gifty-stack">
        <div className="gifty-chips" role="group">
          {FILTERS.map((filter) => (
            <Link key={filter} className="gifty-chip" aria-pressed={filter === status} href={{ pathname: '/settlements', query: { status: filter } }}>
              {t(`settlements.filters.${filter}`)}
            </Link>
          ))}
        </div>
        <p className="gifty-stack">
          {can(session!, 'admin:settlements:request') ? (
            <Link className="gifty-btn" href="/settlements/new" data-testid="new-settlement">{t('settlements.new')}</Link>
          ) : null}
          <Link className="gifty-btn gifty-btn--secondary" href="/settlements/report">{t('settlements.reportLink')}</Link>
        </p>
        {result.data && result.data.items.length > 0 ? (
          <div className="gifty-table-wrap">
            <table className="gifty-table" data-testid="settlement-table">
              <thead>
                <tr>
                  <th>{t('settlements.columns.number')}</th>
                  <th>{t('settlements.columns.kind')}</th>
                  <th>{t('settlements.columns.subject')}</th>
                  <th>{t('settlements.columns.period')}</th>
                  <th>{t('settlements.columns.gross')}</th>
                  <th>{t('settlements.columns.net')}</th>
                  <th>{t('settlements.columns.requested')}</th>
                  <th>{t('settlements.columns.status')}</th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((item) => (
                  <tr key={item.id}>
                    <td dir="ltr"><Link href={`/settlements/${item.id}`}>{item.settlementNumber}</Link></td>
                    <td>{t(`settlements.kinds.${item.kind}`)}</td>
                    <td>{locale === 'ar' ? item.subject.nameAr : item.subject.nameEn}</td>
                    <td dir="ltr">{item.periodStart.slice(0, 10)} → {item.periodEnd.slice(0, 10)}</td>
                    <td dir="ltr">{money(item.grossMinor, item.currencyCode, locale)}</td>
                    <td dir="ltr">{money(item.netMinor, item.currencyCode, locale)}</td>
                    <td>{actor(item.requestedBy)} · {dateTime(item.requestedAt, locale)}</td>
                    <td><span className={`gifty-badge gifty-badge--${TONE[item.status]}`}>{t(`settlements.statuses.${item.status}`)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="gifty-alert gifty-alert--info">{t('settlements.empty')}</p>
        )}
      </div>
    </AppFrame>
  );
}
