'use client';

import type { SettlementDetailDto, SettlementStatus } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi, newIdempotencyKey } from '@/lib/client';

type Busy = 'approve' | 'reject' | 'cancel' | 'settle' | null;

export function SettlementDecision({
  settlementId,
  canDecide,
  canCancel,
  canMarkSettled,
}: {
  settlementId: string;
  canDecide: boolean;
  canCancel: boolean;
  canMarkSettled: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [note, setNote] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<SettlementStatus | null>(null);
  const keys = useRef(new Map<string, string>());

  const keyFor = (fingerprint: string) => {
    const existing = keys.current.get(fingerprint);
    if (existing) return existing;
    const created = newIdempotencyKey('settlement-step');
    keys.current.set(fingerprint, created);
    return created;
  };

  async function run(kind: Exclude<Busy, null>, action: () => Promise<SettlementDetailDto>) {
    setBusy(kind);
    setError(null);
    try {
      const result = await action();
      setDone(result.status);
      router.refresh();
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
    } finally {
      setBusy(null);
    }
  }

  const base = `/api/bff/admin/settlements/${settlementId}`;
  const approve = () => {
    if (!window.confirm(t('settlements.confirmApprove'))) return;
    const trimmed = note.trim();
    void run('approve', () =>
      callApi<SettlementDetailDto>(`${base}/approve`, {
        body: trimmed ? { note: trimmed } : {},
        idempotencyKey: keyFor(`approve|${trimmed}`),
      }),
    );
  };
  const reject = () =>
    run('reject', () => callApi<SettlementDetailDto>(`${base}/reject`, { body: { reason: rejectReason.trim() } }));
  const cancel = () => run('cancel', () => callApi<SettlementDetailDto>(`${base}/cancel`, { body: {} }));
  const markSettled = () => {
    if (!window.confirm(t('settlements.confirmSettle'))) return;
    const trimmed = reference.trim();
    void run('settle', () =>
      callApi<SettlementDetailDto>(`${base}/mark-settled`, {
        body: { paymentReference: trimmed },
        idempotencyKey: keyFor(`settle|${trimmed}`),
      }),
    );
  };

  if (done) {
    return (
      <p className="gifty-alert gifty-alert--success" role="status" data-testid="decision-done">
        {t(`settlements.done.${done}`)}
      </p>
    );
  }

  return (
    <div className="gifty-stack">
      {canDecide ? (
        <>
          <div className="gifty-field">
            <label htmlFor="approve-note">{t('approval.note')}</label>
            <input id="approve-note" className="gifty-input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <button type="button" className="gifty-btn" onClick={approve} disabled={busy !== null} data-testid="approve">
            {busy === 'approve' ? t('approval.approving') : t('approval.approve')}
          </button>
          <div className="gifty-field">
            <label htmlFor="reject-reason">{t('approval.rejectReason')}</label>
            <textarea id="reject-reason" className="gifty-input" rows={2} maxLength={1000} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
          </div>
          <button
            type="button"
            className="gifty-btn gifty-btn--danger"
            onClick={reject}
            disabled={busy !== null || rejectReason.trim().length < 5}
            data-testid="reject"
          >
            {busy === 'reject' ? t('approval.rejecting') : t('approval.reject')}
          </button>
        </>
      ) : null}
      {canCancel ? (
        <button type="button" className="gifty-btn gifty-btn--secondary" onClick={cancel} disabled={busy !== null} data-testid="cancel">
          {busy === 'cancel' ? t('approval.cancelling') : t('approval.cancel')}
        </button>
      ) : null}
      {canMarkSettled ? (
        <>
          <div className="gifty-field">
            <label htmlFor="payment-reference">{t('settlements.paymentReference')}</label>
            <input id="payment-reference" className="gifty-input" dir="ltr" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} />
          </div>
          <button type="button" className="gifty-btn" onClick={markSettled} disabled={busy !== null || reference.trim().length < 3} data-testid="mark-settled">
            {busy === 'settle' ? t('settlements.settling') : t('settlements.markSettled')}
          </button>
        </>
      ) : null}
      {error ? (
        <p className="gifty-alert gifty-alert--error" role="alert" data-testid="decision-error">{error}</p>
      ) : null}
    </div>
  );
}
