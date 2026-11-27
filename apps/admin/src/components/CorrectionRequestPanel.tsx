'use client';

import { parseMajorToMinor, type ApprovalDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi, newIdempotencyKey } from '@/lib/client';

type Kind = 'balance_adjustment' | 'deduction_reversal' | 'redeem_void';

export interface ReversibleDeduction {
  readonly deductionId: string;
  readonly label: string;
}

export function CorrectionRequestPanel({
  cardId,
  deductions,
  voidablePaymentCodeId,
  pendingApprovalId,
}: {
  cardId: string;
  deductions: readonly ReversibleDeduction[];
  voidablePaymentCodeId: string | null;
  pendingApprovalId: string | null;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [kind, setKind] = useState<Kind>('balance_adjustment');
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amountText, setAmountText] = useState('');
  const [deductionId, setDeductionId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<ApprovalDto | null>(null);
  const keys = useRef(new Map<string, string>());

  const amountMinor = parseMajorToMinor(amountText);
  const amountOk = amountMinor !== null && BigInt(amountMinor) > 0n;
  const reasonOk = reason.trim().length >= 10;

  let body: Record<string, unknown> | null = null;
  if (kind === 'balance_adjustment' && amountOk) {
    body = { type: kind, cardId, direction, amountMinor, reason: reason.trim() };
  } else if (kind === 'deduction_reversal' && deductionId) {
    body = { type: kind, deductionId, reason: reason.trim() };
  } else if (kind === 'redeem_void' && voidablePaymentCodeId) {
    body = { type: kind, paymentCodeId: voidablePaymentCodeId, reason: reason.trim() };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!body || !reasonOk) return;
    const fingerprint = JSON.stringify(body);
    const key = keys.current.get(fingerprint) ?? newIdempotencyKey('correction');
    keys.current.set(fingerprint, key);
    setBusy(true);
    setError(null);
    try {
      const result = await callApi<ApprovalDto>('/api/bff/admin/approvals', { body, idempotencyKey: key });
      setCreated(result);
      router.refresh();
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <div className="gifty-stack">
        <p className="gifty-alert gifty-alert--success" role="status" data-testid="request-created">
          {t('card.created')}
        </p>
        <Link href={`/approvals/${created.id}`} data-testid="view-request">{t('card.viewRequest')}</Link>
      </div>
    );
  }

  if (pendingApprovalId) {
    return (
      <div className="gifty-stack">
        <p className="gifty-alert gifty-alert--info" data-testid="pending-exists">
          {t('card.pendingExists')}
        </p>
        <Link href={`/approvals/${pendingApprovalId}`}>{t('card.viewRequest')}</Link>
      </div>
    );
  }

  return (
    <form className="gifty-stack" onSubmit={submit} noValidate>
      <div className="gifty-chips" role="group">
        {(['balance_adjustment', 'deduction_reversal', 'redeem_void'] as const).map((option) => (
          <button
            key={option}
            type="button"
            className="gifty-chip"
            aria-pressed={kind === option}
            onClick={() => setKind(option)}
            data-testid={`kind-${option}`}
          >
            {t(`types.${option}`)}
          </button>
        ))}
      </div>

      {kind === 'balance_adjustment' ? (
        <>
          <div className="gifty-chips" role="group" aria-label={t('card.direction')}>
            {(['credit', 'debit'] as const).map((option) => (
              <button
                key={option}
                type="button"
                className="gifty-chip"
                aria-pressed={direction === option}
                onClick={() => setDirection(option)}
                data-testid={`direction-${option}`}
              >
                {t(`directions.${option}`)}
              </button>
            ))}
          </div>
          <div className="gifty-field">
            <label htmlFor="amount">{t('card.amountInput')}</label>
            <input
              id="amount"
              className="gifty-input"
              inputMode="decimal"
              dir="ltr"
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
            />
            {amountText && !amountOk ? <p className="gifty-alert gifty-alert--error">{t('card.invalidAmount')}</p> : null}
          </div>
        </>
      ) : null}

      {kind === 'deduction_reversal' ? (
        <div className="gifty-field">
          <label htmlFor="deduction">{t('card.reverseTitle')}</label>
          <select id="deduction" className="gifty-input" value={deductionId} onChange={(e) => setDeductionId(e.target.value)}>
            <option value="">{t('card.chooseDeduction')}</option>
            {deductions.map((d) => (
              <option key={d.deductionId} value={d.deductionId}>
                {d.label}
              </option>
            ))}
          </select>
          <p className="gifty-muted">{t('card.reverseHint')}</p>
        </div>
      ) : null}

      {kind === 'redeem_void' ? (
        <p className={voidablePaymentCodeId ? 'gifty-muted' : 'gifty-alert gifty-alert--info'}>
          {voidablePaymentCodeId ? t('card.voidHint') : t('card.voidUnavailable')}
        </p>
      ) : null}

      <div className="gifty-field">
        <label htmlFor="reason">{t('card.reason')}</label>
        <textarea
          id="reason"
          className="gifty-input"
          rows={3}
          maxLength={1000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <p className="gifty-muted">{t('card.requestNote')}</p>
      <button className="gifty-btn" type="submit" disabled={busy || !body || !reasonOk} data-testid="submit-request">
        {busy ? t('card.submitting') : t('card.submit')}
      </button>
      {error ? (
        <p className="gifty-alert gifty-alert--error" role="alert" data-testid="request-error">
          {error}
        </p>
      ) : null}
    </form>
  );
}
