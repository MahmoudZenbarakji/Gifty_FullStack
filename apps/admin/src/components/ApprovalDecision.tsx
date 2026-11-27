'use client';

import type { ApprovalDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi, newIdempotencyKey } from '@/lib/client';

type Busy = 'approve' | 'reject' | 'cancel' | null;

export function ApprovalDecision({
  approvalId,
  canDecide,
  canCancel,
}: {
  approvalId: string;
  canDecide: boolean;
  canCancel: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [note, setNote] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ApprovalDto['status'] | null>(null);
  // A retried click for the same decision reuses its key, so a lost response can never execute twice.
  const keys = useRef(new Map<string, string>());

  const keyFor = (fingerprint: string) => {
    const existing = keys.current.get(fingerprint);
    if (existing) return existing;
    const created = newIdempotencyKey('approve');
    keys.current.set(fingerprint, created);
    return created;
  };

  async function run(kind: Exclude<Busy, null>, action: () => Promise<ApprovalDto>) {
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

  const approve = () => {
    if (!window.confirm(t('approval.confirmApprove'))) return;
    const trimmed = note.trim();
    void run('approve', () =>
      callApi<ApprovalDto>(`/api/bff/admin/approvals/${approvalId}/approve`, {
        body: trimmed ? { note: trimmed } : {},
        idempotencyKey: keyFor(`${approvalId}|${trimmed}`),
      }),
    );
  };
  const reject = () =>
    run('reject', () =>
      callApi<ApprovalDto>(`/api/bff/admin/approvals/${approvalId}/reject`, { body: { reason: rejectReason.trim() } }),
    );
  const cancel = () =>
    run('cancel', () => callApi<ApprovalDto>(`/api/bff/admin/approvals/${approvalId}/cancel`, { body: {} }));

  if (done && done !== 'pending') {
    return (
      <p className="gifty-alert gifty-alert--success" role="status" data-testid="decision-done">
        {t(`approval.done.${done}`)}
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
            <textarea
              id="reject-reason"
              className="gifty-input"
              rows={2}
              maxLength={1000}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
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
      {error ? (
        <p className="gifty-alert gifty-alert--error" role="alert" data-testid="decision-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
