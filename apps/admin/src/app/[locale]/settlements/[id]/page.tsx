import type { SettlementDetailDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { AppFrame } from '@/components/AppFrame';
import { LedgerLines } from '@/components/LedgerLines';
import { SettlementDecision } from '@/components/SettlementDecision';
import { redirect } from '@/i18n/navigation';
import { bpsPercent, dateTime, money } from '@/lib/format';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

const TONE = { proposed: 'stub', approved: 'info', settled: 'ok', rejected: 'restricted', cancelled: 'info' } as const;

export default async function SettlementPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session || !can(session, 'admin:settlements:read')) {
    redirect({ href: '/', locale });
  }
  const result = await apiGet<SettlementDetailDto>(`/admin/settlements/${encodeURIComponent(id)}`);
  if (!result.data) {
    notFound();
  }
  const s = result.data;
  const t = await getTranslations();
  const actor = (a: { displayName: string | null; email: string | null; id: string } | null) =>
    a ? a.displayName ?? a.email ?? a.id : '—';
  const isRequester = s.requestedBy.id === session!.id;
  const subjectName = locale === 'ar' ? s.subject.nameAr : s.subject.nameEn;
  const open = s.status === 'proposed' || s.status === 'approved';

  return (
    <AppFrame
      locale={locale}
      session={session}
      title={`${t('settlements.detail')} · ${s.settlementNumber}`}
      subtitle={s.reason}
      switchPath={`/settlements/${s.id}`}
      active="settlements"
    >
      <SurfaceCard title={t('settlements.summary')} badge={{ label: t(`settlements.statuses.${s.status}`), tone: TONE[s.status] }}>
        <dl className="gifty-kv" data-testid="settlement-summary">
          <div className="gifty-kv-row"><dt>{t('settlements.columns.kind')}</dt><dd>{t(`settlements.kinds.${s.kind}`)}</dd></div>
          <div className="gifty-kv-row"><dt>{t('settlements.columns.subject')}</dt><dd>{subjectName}</dd></div>
          <div className="gifty-kv-row"><dt>{t('settlements.columns.period')}</dt><dd dir="ltr">{s.periodStart.slice(0, 10)} → {s.periodEnd.slice(0, 10)}</dd></div>
          <div className="gifty-kv-row"><dt>{t('settlements.itemCount')}</dt><dd>{s.itemCount}</dd></div>
          <div className="gifty-kv-row"><dt>{t('settlements.gross')}</dt><dd dir="ltr">{money(s.grossMinor, s.currencyCode, locale)}</dd></div>
          <div className="gifty-kv-row">
            <dt>{t('settlements.commission', { rate: bpsPercent(s.commissionBps) })}</dt>
            <dd dir="ltr">{money(s.commissionMinor, s.currencyCode, locale)}</dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t(s.kind === 'partner_cash' ? 'settlements.netPartner' : 'settlements.netMerchant')}</dt>
            <dd dir="ltr"><strong data-testid="settlement-net">{money(s.netMinor, s.currencyCode, locale)}</strong></dd>
          </div>
          <div className="gifty-kv-row"><dt>{t('approval.reason')}</dt><dd>{s.reason}</dd></div>
          <div className="gifty-kv-row"><dt>{t('approval.requestedBy')}</dt><dd>{actor(s.requestedBy)} · {dateTime(s.requestedAt, locale)}</dd></div>
          {s.decidedAt ? (
            <div className="gifty-kv-row">
              <dt>{t('approval.decidedBy')}</dt>
              <dd data-testid="settlement-decided-by">{actor(s.decidedBy)} · {dateTime(s.decidedAt, locale)}</dd>
            </div>
          ) : null}
          {s.decisionReason ? (
            <div className="gifty-kv-row"><dt>{t('approval.decisionReason')}</dt><dd>{s.decisionReason}</dd></div>
          ) : null}
          {s.approvalLedgerTxId ? (
            <div className="gifty-kv-row"><dt>{t('settlements.approvalTx')}</dt><dd dir="ltr"><code>{s.approvalLedgerTxId}</code></dd></div>
          ) : null}
          {s.settledAt ? (
            <>
              <div className="gifty-kv-row"><dt>{t('settlements.settledBy')}</dt><dd>{actor(s.settledBy)} · {dateTime(s.settledAt, locale)}</dd></div>
              <div className="gifty-kv-row"><dt>{t('settlements.paymentReference')}</dt><dd dir="ltr">{s.paymentReference}</dd></div>
              {s.settlementLedgerTxId ? (
                <div className="gifty-kv-row"><dt>{t('settlements.settleTx')}</dt><dd dir="ltr"><code>{s.settlementLedgerTxId}</code></dd></div>
              ) : null}
            </>
          ) : null}
        </dl>
      </SurfaceCard>

      <div className="gifty-wide gifty-stack">
        <SurfaceCard title={s.approvalLedgerTxId ? t('settlements.approvalPosted') : t('settlements.approvalLines')}>
          <LedgerLines lines={s.approvalLedgerLines} currencyCode={s.currencyCode} locale={locale} testId="approval-lines" />
        </SurfaceCard>
        <SurfaceCard title={s.settlementLedgerTxId ? t('settlements.settlePosted') : t('settlements.settleLines')}>
          <LedgerLines lines={s.settleLedgerLines} currencyCode={s.currencyCode} locale={locale} testId="settle-lines" />
        </SurfaceCard>

        {open ? (
          <SurfaceCard title={t('settlements.nextStep')} badge={{ label: 'Maker-Checker', tone: 'restricted' }}>
            {s.status === 'proposed' && isRequester ? (
              <p className="gifty-alert gifty-alert--info" data-testid="self-notice">{t('settlements.selfNotice')}</p>
            ) : null}
            {s.status === 'proposed' && !isRequester && !can(session!, 'admin:settlements:decide') ? (
              <p className="gifty-alert gifty-alert--info">{t('approval.noPermission')}</p>
            ) : null}
            {s.status === 'approved' && !s.viewerCanMarkSettled ? (
              <p className="gifty-alert gifty-alert--info">{t('settlements.awaitingCash')}</p>
            ) : null}
            <SettlementDecision
              settlementId={s.id}
              canDecide={s.viewerCanDecide}
              canCancel={s.viewerCanCancel}
              canMarkSettled={s.viewerCanMarkSettled}
            />
          </SurfaceCard>
        ) : null}

        <SurfaceCard title={t('settlements.items')}>
          <div className="gifty-table-wrap">
            <table className="gifty-table" data-testid="settlement-items">
              <thead>
                <tr>
                  <th>{t('settlements.reference')}</th>
                  <th>{t('settlements.occurredAt')}</th>
                  <th>{t('settlements.amount')}</th>
                </tr>
              </thead>
              <tbody>
                {s.items.map((item) => (
                  <tr key={item.itemId}>
                    <td dir="ltr">{item.reference}</td>
                    <td>{dateTime(item.occurredAt, locale)}</td>
                    <td dir="ltr">{money(item.amountMinor, s.currencyCode, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            <a className="gifty-btn gifty-btn--secondary" href={`/api/bff/admin/settlements/${s.id}/items.csv`} download data-testid="items-csv">
              {t('settlements.exportCsv')}
            </a>
          </p>
        </SurfaceCard>
      </div>
    </AppFrame>
  );
}
