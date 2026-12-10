import type { AdminCardDetailDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { AppFrame } from '@/components/AppFrame';
import { ApprovalTable } from '@/components/ApprovalTable';
import { CorrectionRequestPanel } from '@/components/CorrectionRequestPanel';
import { redirect } from '@/i18n/navigation';
import { dateTime, money, signedMoney } from '@/lib/format';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function CardPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
  }
  const result = await apiGet<AdminCardDetailDto>(`/admin/cards/${encodeURIComponent(id)}`);
  if (!result.data) {
    notFound();
  }
  const { card, redeem, deductions, corrections, ledger, approvals } = result.data;
  const t = await getTranslations();
  const pick = (ar: string | null, en: string | null) => (locale === 'ar' ? ar : en) ?? '—';
  const ccy = card.currencyCode;
  const pendingApproval = approvals.find((a) => a.status === 'pending');
  const unspent = card.balanceMinor === card.faceValueMinor && deductions.length === 0;
  const voidable =
    redeem && !redeem.voided && redeem.status === 'paid' && card.status !== 'voided' && unspent ? redeem.paymentCodeId : null;
  const reversible = deductions
    .filter((d) => !d.reversed)
    .map((d) => ({
      deductionId: d.deductionId,
      label: `${d.receiptNumber} · ${money(d.amountMinor, ccy, locale)} · ${dateTime(d.spentAt, locale)}`,
    }));

  return (
    <AppFrame
      locale={locale}
      session={session}
      title={t('card.title', { code: `\u2066${card.maskedCode}\u2069` })}
      subtitle={`${pick(card.merchantNameAr, card.merchantNameEn)} · ${card.ownerMaskedName}`}
      switchPath={`/cards/${card.id}`}
      active="cards"
    >
      <SurfaceCard title={t('card.summary')} badge={{ label: t(`cardStatuses.${card.status}`), tone: card.status === 'voided' || card.status === 'blocked' ? 'restricted' : 'ok' }}>
        <p className="gifty-amount" data-testid="card-balance">
          {money(card.balanceMinor, ccy, locale)}
        </p>
        <dl className="gifty-kv">
          <div className="gifty-kv-row">
            <dt>{t('card.faceValue')}</dt>
            <dd>{money(card.faceValueMinor, ccy, locale)}</dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('card.merchant')}</dt>
            <dd>{pick(card.merchantNameAr, card.merchantNameEn)}</dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('card.owner')}</dt>
            <dd>{card.ownerMaskedName}</dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('card.order')}</dt>
            <dd dir="ltr">{card.orderNumber}</dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('card.paymentMethod')}</dt>
            <dd>{t(`paymentMethods.${card.paymentMethod ?? 'none'}`)}</dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('card.issued')}</dt>
            <dd>{dateTime(card.issuedAt, locale)}</dd>
          </div>
          <div className="gifty-kv-row">
            <dt>{t('card.expires')}</dt>
            <dd>{dateTime(card.expiresAt, locale)}</dd>
          </div>
        </dl>
      </SurfaceCard>

      <SurfaceCard title={t('card.requestTitle')} badge={{ label: 'Maker-Checker', tone: 'restricted' }}>
        {!can(session!, 'admin:approvals:request') ? (
          <p className="gifty-alert gifty-alert--info">{t('card.noRequestPermission')}</p>
        ) : (
          <CorrectionRequestPanel
            cardId={card.id}
            deductions={reversible}
            voidablePaymentCodeId={voidable}
            pendingApprovalId={pendingApproval?.id ?? null}
          />
        )}
      </SurfaceCard>

      <SurfaceCard title={t('card.redeemTitle')} badge={redeem?.voided ? { label: t('card.voidedBadge'), tone: 'restricted' } : undefined}>
        {redeem ? (
          <dl className="gifty-kv">
            <div className="gifty-kv-row">
              <dt>{t('card.paymentCode')}</dt>
              <dd dir="ltr">{redeem.code}</dd>
            </div>
            <div className="gifty-kv-row">
              <dt>{t('card.amountCollected')}</dt>
              <dd>{money(redeem.amountMinor, ccy, locale)}</dd>
            </div>
            <div className="gifty-kv-row">
              <dt>{t('card.partner')}</dt>
              <dd>{pick(redeem.partnerNameAr, redeem.partnerNameEn)}</dd>
            </div>
            <div className="gifty-kv-row">
              <dt>{t('card.shop')}</dt>
              <dd>{pick(redeem.shopNameAr, redeem.shopNameEn)}</dd>
            </div>
            {redeem.redeemedAt ? (
              <div className="gifty-kv-row">
                <dt>{t('card.redeemedAt')}</dt>
                <dd>{dateTime(redeem.redeemedAt, locale)}</dd>
              </div>
            ) : null}
          </dl>
        ) : (
          <p className="gifty-muted">{t('card.redeemNone')}</p>
        )}
      </SurfaceCard>

      <div className="gifty-wide">
        <SurfaceCard title={t('card.deductionsTitle')}>
          {deductions.length === 0 ? (
            <p className="gifty-muted">{t('card.deductionsNone')}</p>
          ) : (
            <div className="gifty-table-wrap">
              <table className="gifty-table" data-testid="deductions-table">
                <thead>
                  <tr>
                    <th>{t('card.receipt')}</th>
                    <th>{t('card.spentAt')}</th>
                    <th>{t('card.branch')}</th>
                    <th>{t('card.amount')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {deductions.map((d) => (
                    <tr key={d.deductionId}>
                      <td dir="ltr">{d.receiptNumber}</td>
                      <td>{dateTime(d.spentAt, locale)}</td>
                      <td>{pick(d.branchNameAr, d.branchNameEn)}</td>
                      <td>{money(d.amountMinor, ccy, locale)}</td>
                      <td>{d.reversed ? <span className="gifty-badge gifty-badge--info">{t('card.reversed')}</span> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SurfaceCard>
      </div>

      <div className="gifty-wide">
        <SurfaceCard title={t('card.approvalsTitle')}>
          {approvals.length === 0 ? (
            <p className="gifty-muted">{t('card.approvalsNone')}</p>
          ) : (
            <ApprovalTable items={approvals} locale={locale} viewerId={session!.id} />
          )}
        </SurfaceCard>
      </div>

      <div className="gifty-wide">
        <SurfaceCard title={t('card.correctionsTitle')}>
          {corrections.length === 0 ? (
            <p className="gifty-muted">{t('card.correctionsNone')}</p>
          ) : (
            <ul className="gifty-list">
              {corrections.map((c) => (
                <li key={c.id} className="gifty-list-item">
                  <span>
                    <strong>{t(`types.${c.kind}`)}</strong>
                    <br />
                    <span className="gifty-muted">
                      {dateTime(c.createdAt, locale)} · {c.reason}
                    </span>
                  </span>
                  <strong dir="ltr">{signedMoney(c.deltaMinor, ccy, locale)}</strong>
                </li>
              ))}
            </ul>
          )}
        </SurfaceCard>
      </div>

      <div className="gifty-wide">
        <SurfaceCard title={t('card.ledgerTitle')} badge={{ label: 'Append-only', tone: 'ok' }}>
          {!can(session!, 'admin:ledger:read') ? (
            <p className="gifty-muted">{t('card.ledgerHidden')}</p>
          ) : (
            <div className="gifty-table-wrap">
              <table className="gifty-table" data-testid="ledger-table">
                <thead>
                  <tr>
                    <th>{t('card.spentAt')}</th>
                    <th>{t('card.txType')}</th>
                    <th>{t('approval.account')}</th>
                    <th>{t('approval.debit')}</th>
                    <th>{t('approval.credit')}</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((line) => (
                    <tr key={`${line.transactionId}-${line.accountCode}-${line.direction}`}>
                      <td>{dateTime(line.createdAt, locale)}</td>
                      <td dir="ltr">
                        <code>{line.txType}</code>
                      </td>
                      <td dir="ltr">
                        <code>{line.accountCode}</code>
                      </td>
                      <td>{line.direction === 'debit' ? money(line.amountMinor, ccy, locale) : ''}</td>
                      <td>{line.direction === 'credit' ? money(line.amountMinor, ccy, locale) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SurfaceCard>
      </div>
    </AppFrame>
  );
}
