import type { AdminSettlementSubjectReportDto, AdminSettlementsReportDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { redirect } from '@/i18n/navigation';
import { bpsPercent, money } from '@/lib/format';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function SubjectTable({
  rows,
  locale,
  testId,
  countLabel,
  t,
}: {
  rows: readonly AdminSettlementSubjectReportDto[];
  locale: string;
  testId: string;
  countLabel: string;
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  return (
    <div className="gifty-table-wrap">
      <table className="gifty-table" data-testid={testId}>
        <thead>
          <tr>
            <th>{t('settlements.columns.subject')}</th>
            <th>{countLabel}</th>
            <th>{t('settlementReport.volume')}</th>
            <th>{t('settlementReport.voided')}</th>
            <th>{t('settlementReport.rate')}</th>
            <th>{t('settlementReport.unsettled')}</th>
            <th>{t('settlementReport.pending')}</th>
            <th>{t('settlementReport.settled')}</th>
            <th>{t('settlementReport.ledgerBalance')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.subjectId}>
              <td>{locale === 'ar' ? row.nameAr : row.nameEn}</td>
              <td>{row.count}</td>
              <td dir="ltr">{money(row.volumeMinor, row.currencyCode, locale)}</td>
              <td dir="ltr">{money(row.voidedVolumeMinor, row.currencyCode, locale)} ({row.voidedCount})</td>
              <td dir="ltr">{bpsPercent(row.commissionBps)}</td>
              <td dir="ltr">{money(row.progress.unsettledMinor, row.currencyCode, locale)}</td>
              <td dir="ltr">{money(row.progress.pendingMinor, row.currencyCode, locale)}</td>
              <td dir="ltr">{money(row.progress.settledMinor, row.currencyCode, locale)}</td>
              <td dir="ltr">{money(row.ledgerBalanceMinor, row.currencyCode, locale)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function SettlementReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session || !can(session, 'admin:settlements:read')) {
    redirect({ href: '/', locale });
  }
  const sp = await searchParams;
  const query = new URLSearchParams();
  if (sp.from && DATE.test(sp.from)) query.set('from', sp.from);
  if (sp.to && DATE.test(sp.to)) query.set('to', sp.to);
  const qs = query.size ? `?${query}` : '';
  const t = await getTranslations();
  const result = await apiGet<AdminSettlementsReportDto>(`/admin/reports/settlements${qs}`);
  const report = result.data;

  return (
    <AppFrame locale={locale} session={session} title={t('settlementReport.title')} subtitle={t('settlementReport.subtitle')} switchPath="/settlements/report" active="settlements">
      <div className="gifty-wide gifty-stack">
        <form method="get" className="gifty-stack" data-testid="report-filter">
          <div className="gifty-field">
            <label htmlFor="from">{t('settlements.from')}</label>
            <input id="from" name="from" type="date" className="gifty-input" dir="ltr" defaultValue={report?.period.fromDate ?? sp.from ?? ''} />
          </div>
          <div className="gifty-field">
            <label htmlFor="to">{t('settlements.to')}</label>
            <input id="to" name="to" type="date" className="gifty-input" dir="ltr" defaultValue={report?.period.toDate ?? sp.to ?? ''} />
          </div>
          <button type="submit" className="gifty-btn">{t('settlementReport.apply')}</button>
          <a className="gifty-btn gifty-btn--secondary" href={`/api/bff/admin/reports/settlements.csv${qs}`} download data-testid="export-csv">
            {t('settlements.exportCsv')}
          </a>
        </form>
        {report ? (
          <>
            <SurfaceCard title={t('settlementReport.partners')}>
              {report.partners.length > 0 ? (
                <SubjectTable rows={report.partners} locale={locale} testId="partner-rows" countLabel={t('settlementReport.redeems')} t={t} />
              ) : (
                <p className="gifty-alert gifty-alert--info">{t('settlementReport.none')}</p>
              )}
            </SurfaceCard>
            <SurfaceCard title={t('settlementReport.merchants')}>
              {report.merchants.length > 0 ? (
                <SubjectTable rows={report.merchants} locale={locale} testId="merchant-rows" countLabel={t('settlementReport.deductions')} t={t} />
              ) : (
                <p className="gifty-alert gifty-alert--info">{t('settlementReport.none')}</p>
              )}
            </SurfaceCard>
          </>
        ) : (
          <p className="gifty-alert gifty-alert--error">{result.status === 400 ? t('settlementReport.badPeriod') : t('settlementReport.unavailable')}</p>
        )}
      </div>
    </AppFrame>
  );
}
