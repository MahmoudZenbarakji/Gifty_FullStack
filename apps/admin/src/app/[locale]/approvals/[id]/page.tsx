import type { ApprovalDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { AppFrame } from '@/components/AppFrame';
import { ApprovalDecision } from '@/components/ApprovalDecision';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime, money, signedMoney } from '@/lib/format';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

const STATUS_TONE = { pending: 'stub', approved: 'ok', rejected: 'restricted', cancelled: 'info' } as const;

export default async function ApprovalPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
  }
  const result = await apiGet<ApprovalDto>(`/admin/approvals/${encodeURIComponent(id)}`);
  if (!result.data) {
    notFound();
  }
  const approval = result.data;
  const t = await getTranslations();
  const actor = (a: ApprovalDto['requestedBy'] | null) => (a ? a.displayName ?? a.email ?? a.id : '—');
  const isRequester = approval.requestedBy.id === session!.id;

  return (
    <AppFrame
      locale={locale}
      session={session}
      title={`${t('approval.title')} · ${t(`types.${approval.actionType}`)}`}
      subtitle={approval.reason}
      switchPath={`/approvals/${approval.id}`}
      active="approvals"
    >
      <SurfaceCard
        title={t('approval.summary')}
        badge={{ label: t(`approvalStatuses.${approval.status}`), tone: STATUS_TONE[approval.status] }}
      >
        <dl className="gifty-kv" data-testid="approval-summary">
          <div className="gifty-kv-row">
            <dt>{t('approval.card')}</dt>
            <dd>
              <Link href={`/cards/${approval.cardId}`} dir="ltr">{approval.maskedCode}</Link>
            </dd>
          </div>
          {approval.sourceReference ? (
            <div className="gifty-kv-row">
              <dt>{t('approval.sourceReference')}</dt>
              <dd dir="ltr">{approval.sourceReference}</dd>
            </div>
          ) : null}
          <div className="gifty-kv-row">
            <dt>{t('approval.change')}</dt>
            <dd dir="ltr" data-testid="approval-delta">
              <strong>{signedMoney(approval.deltaMinor, approval.currencyCode, locale)}</strong>
            </dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('approval.before')}</dt>
            <dd>
              {money(approval.before.balanceMinor, approval.currencyCode, locale)} · {t(`cardStatuses.${approval.before.status}`)}
            </dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('approval.after')}</dt>
            <dd data-testid="approval-after">
              {money(approval.after.balanceMinor, approval.currencyCode, locale)} · {t(`cardStatuses.${approval.after.status}`)}
            </dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('approval.reason')}</dt>
            <dd>{approval.reason}</dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('approval.requestedBy')}</dt>
            <dd>{actor(approval.requestedBy)}</dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('approval.requestedAt')}</dt>
            <dd>{dateTime(approval.requestedAt, locale)}</dd>
          </div>
          {approval.decidedAt ? (
            <>
              <div className="gifty-kv-row">
                <dt>{t('approval.decidedBy')}</dt>
                <dd data-testid="approval-decided-by">{actor(approval.decidedBy)}</dd>
              </div>
              <div className="gifty-kv-row">
                <dt>{t('approval.decidedAt')}</dt>
                <dd>{dateTime(approval.decidedAt, locale)}</dd>
              </div>
            </>
          ) : null}
          {approval.decisionReason ? (
            <div className="gifty-kv-row">
              <dt>{t('approval.decisionReason')}</dt>
              <dd>{approval.decisionReason}</dd>
            </div>
          ) : null}
          {approval.executedLedgerTxId ? (
            <div className="gifty-kv-row">
              <dt>{t('approval.executedTx')}</dt>
              <dd dir="ltr">
                <code>{approval.executedLedgerTxId}</code>
              </dd>
            </div>
          ) : null}
        </dl>
      </SurfaceCard>

      <div className="gifty-wide">
        <SurfaceCard title={approval.status === 'approved' ? t('approval.ledgerPosted') : t('approval.ledgerPreview')}>
          <div className="gifty-table-wrap">
            <table className="gifty-table" data-testid="ledger-preview">
              <thead>
                <tr>
                  <th>{t('approval.account')}</th>
                  <th>{t('approval.debit')}</th>
                  <th>{t('approval.credit')}</th>
                </tr>
              </thead>
              <tbody>
                {approval.ledgerPreview.map((line) => (
                  <tr key={`${line.accountCode}-${line.direction}`}>
                    <td dir="ltr">
                      <code>{line.accountCode}</code>
                    </td>
                    <td>{line.direction === 'debit' ? money(line.amountMinor, approval.currencyCode, locale) : ''}</td>
                    <td>{line.direction === 'credit' ? money(line.amountMinor, approval.currencyCode, locale) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SurfaceCard>
      </div>

      {approval.status === 'pending' ? (
        <SurfaceCard title={t('approval.decideTitle')} badge={{ label: 'Maker-Checker', tone: 'restricted' }}>
          {isRequester ? (
            <p className="gifty-alert gifty-alert--info" data-testid="self-notice">
              {t('approval.selfNotice')}
            </p>
          ) : !can(session!, 'admin:approvals:decide') ? (
            <p className="gifty-alert gifty-alert--info">{t('approval.noPermission')}</p>
          ) : null}
          <ApprovalDecision approvalId={approval.id} canDecide={approval.viewerCanDecide} canCancel={approval.viewerCanCancel} />
        </SurfaceCard>
      ) : null}
    </AppFrame>
  );
}
