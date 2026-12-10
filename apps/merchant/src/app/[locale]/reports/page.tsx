import type {
  MerchantReceiptReportDto,
  MerchantReportDto,
  SettlementProgressDto,
  TenantSettlementListDto,
} from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { redirect } from '@/i18n/navigation';
import { bpsPercent, dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const ROW_PREVIEW = 100;

function Progress({ progress, currency, locale, t }: {
  progress: SettlementProgressDto;
  currency: string;
  locale: string;
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  return (
    <dl className="gifty-kv" data-testid="settlement-progress">
      <div className="gifty-kv-row">
        <dt>{t('progress.unsettled')}</dt>
        <dd dir="ltr">{money(progress.unsettledMinor, currency, locale)} ({progress.unsettledCount})</dd>
      </div>
      <div className="gifty-kv-row">
        <dt>{t('progress.pending')}</dt>
        <dd dir="ltr">{money(progress.pendingMinor, currency, locale)} ({progress.pendingCount})</dd>
      </div>
      <div className="gifty-kv-row">
        <dt>{t('progress.settled')}</dt>
        <dd dir="ltr">{money(progress.settledMinor, currency, locale)} ({progress.settledCount})</dd>
      </div>
    </dl>
  );
}

export default async function MerchantReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ from?: string; to?: string; branchId?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) {
    redirect({ href: '/', locale });
  }
  const sp = await searchParams;
  const query = new URLSearchParams();
  if (sp.from && DATE.test(sp.from)) query.set('from', sp.from);
  if (sp.to && DATE.test(sp.to)) query.set('to', sp.to);
  if (sp.branchId && UUID.test(sp.branchId)) query.set('branchId', sp.branchId);
  const qs = query.size ? `?${query}` : '';

  const t = await getTranslations('reports');
  const [summary, rows, settlements] = await Promise.all([
    apiGet<MerchantReportDto>(`/merchant/reports/summary${qs}`),
    apiGet<MerchantReceiptReportDto>(`/merchant/reports/receipts${qs}`),
    apiGet<TenantSettlementListDto>('/merchant/settlements'),
  ]);
  const report = summary.data;

  return (
    <AppFrame locale={locale} signedIn title={t('title')} subtitle={t('subtitle')} switchPath="/reports" active="reports">
      <div className="gifty-wide gifty-stack">
        <form method="get" className="gifty-stack" data-testid="report-filter">
          <div className="gifty-field">
            <label htmlFor="from">{t('from')}</label>
            <input id="from" name="from" type="date" className="gifty-input" defaultValue={report?.period.fromDate ?? sp.from ?? ''} dir="ltr" />
          </div>
          <div className="gifty-field">
            <label htmlFor="to">{t('to')}</label>
            <input id="to" name="to" type="date" className="gifty-input" defaultValue={report?.period.toDate ?? sp.to ?? ''} dir="ltr" />
          </div>
          {sp.branchId && UUID.test(sp.branchId) ? <input type="hidden" name="branchId" value={sp.branchId} /> : null}
          <button type="submit" className="gifty-btn">{t('apply')}</button>
        </form>

        {!report ? (
          <p className="gifty-alert gifty-alert--info" data-testid="report-unavailable">
            {summary.status === 403 ? t('noAccess') : t('unavailable')}
          </p>
        ) : (
          <>
            <SurfaceCard title={t('summary')}>
              <dl className="gifty-kv" data-testid="report-totals">
                <div className="gifty-kv-row">
                  <dt>{t('receiptCount')}</dt>
                  <dd>{report.totals.receiptCount}</dd>
                </div>
                <div className="gifty-kv-row">
                  <dt>{t('deductionVolume')}</dt>
                  <dd dir="ltr">{money(report.totals.deductionVolumeMinor, report.currencyCode, locale)}</dd>
                </div>
                <div className="gifty-kv-row">
                  <dt>{t('averageReceipt')}</dt>
                  <dd dir="ltr">{money(report.totals.averageReceiptMinor, report.currencyCode, locale)}</dd>
                </div>
                <div className="gifty-kv-row">
                  <dt>{t('reversed')}</dt>
                  <dd dir="ltr">
                    {money(report.totals.reversedVolumeMinor, report.currencyCode, locale)} ({report.totals.reversedCount})
                  </dd>
                </div>
                <div className="gifty-kv-row">
                  <dt>{t('netVolume')}</dt>
                  <dd dir="ltr"><strong>{money(report.totals.netVolumeMinor, report.currencyCode, locale)}</strong></dd>
                </div>
                <div className="gifty-kv-row">
                  <dt>{t('commission', { rate: bpsPercent(report.totals.commission.commissionBps) })}</dt>
                  <dd dir="ltr">{money(report.totals.commission.commissionMinor, report.currencyCode, locale)}</dd>
                </div>
                <div className="gifty-kv-row">
                  <dt>{t('payout')}</dt>
                  <dd dir="ltr">{money(report.totals.commission.netMinor, report.currencyCode, locale)}</dd>
                </div>
              </dl>
            </SurfaceCard>

            <SurfaceCard title={t('progress.title')}>
              <Progress progress={report.totals.progress} currency={report.currencyCode} locale={locale} t={t} />
              <p className="gifty-muted">{t('progress.hint')}</p>
            </SurfaceCard>

            {report.byBranch.length > 0 ? (
              <SurfaceCard title={t('byBranch')}>
                <div className="gifty-table-wrap">
                  <table className="gifty-table" data-testid="by-branch">
                    <thead>
                      <tr>
                        <th>{t('branch')}</th>
                        <th>{t('receiptCount')}</th>
                        <th>{t('deductionVolume')}</th>
                        <th>{t('reversed')}</th>
                        <th>{t('netVolume')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byBranch.map((branch) => (
                        <tr key={branch.branchId}>
                          <td>{locale === 'ar' ? branch.nameAr : branch.nameEn} <span className="gifty-muted" dir="ltr">({branch.code})</span></td>
                          <td>{branch.receiptCount}</td>
                          <td dir="ltr">{money(branch.deductionVolumeMinor, report.currencyCode, locale)}</td>
                          <td dir="ltr">{money(branch.reversedVolumeMinor, report.currencyCode, locale)}</td>
                          <td dir="ltr">{money(branch.netVolumeMinor, report.currencyCode, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SurfaceCard>
            ) : null}

            {report.byStaff.length > 0 ? (
              <SurfaceCard title={t('byStaff')}>
                <div className="gifty-table-wrap">
                  <table className="gifty-table" data-testid="by-staff">
                    <thead>
                      <tr>
                        <th>{t('cashier')}</th>
                        <th>{t('branch')}</th>
                        <th>{t('receiptCount')}</th>
                        <th>{t('deductionVolume')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byStaff.map((staff) => (
                        <tr key={staff.userId}>
                          <td>{staff.displayName ?? '—'}</td>
                          <td dir="ltr">{staff.branchCode}</td>
                          <td>{staff.receiptCount}</td>
                          <td dir="ltr">{money(staff.deductionVolumeMinor, report.currencyCode, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SurfaceCard>
            ) : null}

            {report.byDay.length > 0 ? (
              <SurfaceCard title={t('byDay')}>
                <div className="gifty-table-wrap">
                  <table className="gifty-table" data-testid="by-day">
                    <thead>
                      <tr>
                        <th>{t('day')}</th>
                        <th>{t('receiptCount')}</th>
                        <th>{t('deductionVolume')}</th>
                        <th>{t('reversed')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byDay.map((day) => (
                        <tr key={day.date}>
                          <td dir="ltr">{day.date}</td>
                          <td>{day.count}</td>
                          <td dir="ltr">{money(day.volumeMinor, report.currencyCode, locale)}</td>
                          <td dir="ltr">{money(day.voidedVolumeMinor, report.currencyCode, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SurfaceCard>
            ) : null}
          </>
        )}

        {rows.data ? (
          <SurfaceCard title={t('receipts')}>
            <p>
              <a className="gifty-btn gifty-btn--secondary" href={`/api/bff/merchant/reports/receipts.csv${qs}`} download data-testid="export-csv">
                {t('exportCsv')}
              </a>
            </p>
            {rows.data.truncated ? <p className="gifty-alert gifty-alert--info">{t('truncated')}</p> : null}
            {rows.data.rows.length === 0 ? (
              <p className="gifty-alert gifty-alert--info">{t('empty')}</p>
            ) : (
              <div className="gifty-table-wrap">
                <table className="gifty-table" data-testid="receipt-rows">
                  <thead>
                    <tr>
                      <th>{t('receipt')}</th>
                      <th>{t('time')}</th>
                      <th>{t('branch')}</th>
                      <th>{t('card')}</th>
                      <th>{t('amount')}</th>
                      <th>{t('status')}</th>
                      <th>{t('settlement')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.data.rows.slice(0, ROW_PREVIEW).map((row) => (
                      <tr key={row.deductionId}>
                        <td dir="ltr">{row.receiptNumber}</td>
                        <td>{dateTime(row.spentAt, locale)}</td>
                        <td dir="ltr">{row.branchCode}</td>
                        <td dir="ltr">{row.maskedCardCode}</td>
                        <td dir="ltr">{money(row.amountMinor, row.currencyCode, locale)}</td>
                        <td>
                          <span className={`gifty-badge gifty-badge--${row.status === 'reversed' ? 'restricted' : 'ok'}`}>
                            {t(`rowStatus.${row.status}`)}
                          </span>
                        </td>
                        <td dir="ltr">{row.settlementNumber ? `${row.settlementNumber} · ${t(`settlementStatus.${row.settlementStatus}`)}` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {rows.data.rows.length > ROW_PREVIEW ? <p className="gifty-muted">{t('previewNote', { count: ROW_PREVIEW })}</p> : null}
          </SurfaceCard>
        ) : null}

        {settlements.data ? (
          <SurfaceCard title={t('settlements')}>
            {settlements.data.items.length === 0 ? (
              <p className="gifty-alert gifty-alert--info">{t('noSettlements')}</p>
            ) : (
              <div className="gifty-table-wrap">
                <table className="gifty-table" data-testid="settlements">
                  <thead>
                    <tr>
                      <th>{t('settlementNumber')}</th>
                      <th>{t('periodCol')}</th>
                      <th>{t('gross')}</th>
                      <th>{t('commissionCol')}</th>
                      <th>{t('net')}</th>
                      <th>{t('status')}</th>
                      <th>{t('reference')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settlements.data.items.map((item) => (
                      <tr key={item.id}>
                        <td dir="ltr">{item.settlementNumber}</td>
                        <td dir="ltr">{item.periodStart.slice(0, 10)} → {item.periodEnd.slice(0, 10)}</td>
                        <td dir="ltr">{money(item.grossMinor, item.currencyCode, locale)}</td>
                        <td dir="ltr">{money(item.commissionMinor, item.currencyCode, locale)}</td>
                        <td dir="ltr"><strong>{money(item.netMinor, item.currencyCode, locale)}</strong></td>
                        <td>
                          <span className={`gifty-badge gifty-badge--${item.status === 'settled' ? 'ok' : 'stub'}`}>
                            {t(`settlementStatus.${item.status}`)}
                          </span>
                        </td>
                        <td dir="ltr">{item.paymentReference ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SurfaceCard>
        ) : null}
      </div>
    </AppFrame>
  );
}
