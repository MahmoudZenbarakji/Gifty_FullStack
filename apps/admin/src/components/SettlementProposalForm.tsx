'use client';

import type { SettlementDetailDto, SettlementKind, SettlementPreviewDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { LedgerLines } from './LedgerLines';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi, newIdempotencyKey } from '@/lib/client';
import { money } from '@/lib/format';

interface SubjectOption {
  readonly kind: SettlementKind;
  readonly id: string;
  readonly label: string;
}

export function SettlementProposalForm({ subjects, locale }: { subjects: readonly SubjectOption[]; locale: string }) {
  const t = useTranslations();
  const router = useRouter();
  const [kind, setKind] = useState<SettlementKind>('partner_cash');
  const [subjectId, setSubjectId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<SettlementPreviewDto | null>(null);
  const [previewKey, setPreviewKey] = useState('');
  const [busy, setBusy] = useState<'preview' | 'propose' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const keys = useRef(new Map<string, string>());

  const options = subjects.filter((s) => s.kind === kind);
  const fingerprint = `${kind}|${subjectId}|${from}|${to}`;
  const previewFresh = preview !== null && previewKey === fingerprint;
  const ready = subjectId !== '' && from !== '' && to !== '';

  const fail = (err: unknown) => {
    const code = err instanceof ApiCallError ? err.code : 'generic';
    setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
  };

  async function loadPreview() {
    setBusy('preview');
    setError(null);
    try {
      const query = new URLSearchParams({ kind, subjectId, from, to });
      setPreview(await callApi<SettlementPreviewDto>(`/api/bff/admin/settlements/preview?${query}`));
      setPreviewKey(fingerprint);
    } catch (err) {
      setPreview(null);
      fail(err);
    } finally {
      setBusy(null);
    }
  }

  async function propose() {
    if (!window.confirm(t('settlements.confirmPropose'))) return;
    setBusy('propose');
    setError(null);
    const body = { kind, subjectId, from, to, reason: reason.trim() };
    const key = `${fingerprint}|${body.reason}`;
    let idempotencyKey = keys.current.get(key);
    if (!idempotencyKey) {
      idempotencyKey = newIdempotencyKey('settlement');
      keys.current.set(key, idempotencyKey);
    }
    try {
      const created = await callApi<SettlementDetailDto>('/api/bff/admin/settlements', { body, idempotencyKey });
      router.push(`/settlements/${created.id}`);
    } catch (err) {
      fail(err);
      setBusy(null);
    }
  }

  return (
    <div className="gifty-stack">
      <div className="gifty-field">
        <label htmlFor="kind">{t('settlements.columns.kind')}</label>
        <select
          id="kind"
          className="gifty-input"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as SettlementKind);
            setSubjectId('');
          }}
        >
          <option value="partner_cash">{t('settlements.kinds.partner_cash')}</option>
          <option value="merchant_payout">{t('settlements.kinds.merchant_payout')}</option>
        </select>
      </div>
      <div className="gifty-field">
        <label htmlFor="subject">{t('settlements.columns.subject')}</label>
        <select id="subject" className="gifty-input" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
          <option value="">{t('settlements.chooseSubject')}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>{o.label}</option>
          ))}
        </select>
      </div>
      <div className="gifty-field">
        <label htmlFor="from">{t('settlements.from')}</label>
        <input id="from" type="date" className="gifty-input" dir="ltr" value={from} onChange={(e) => setFrom(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="to">{t('settlements.to')}</label>
        <input id="to" type="date" className="gifty-input" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <button type="button" className="gifty-btn gifty-btn--secondary" onClick={loadPreview} disabled={!ready || busy !== null} data-testid="preview">
        {busy === 'preview' ? t('settlements.previewing') : t('settlements.preview')}
      </button>

      {previewFresh && preview ? (
        <div className="gifty-stack" data-testid="settlement-preview">
          <dl className="gifty-kv">
            <div className="gifty-kv-row">
              <dt>{t('settlements.itemCount')}</dt>
              <dd data-testid="preview-count">{preview.itemCount}</dd>
            </div>
            <div className="gifty-kv-row">
              <dt>{t('settlements.gross')}</dt>
              <dd dir="ltr">{money(preview.grossMinor, preview.currencyCode, locale)}</dd>
            </div>
            <div className="gifty-kv-row">
              <dt>{t('settlements.commission', { rate: preview.commissionBps / 100 })}</dt>
              <dd dir="ltr">{money(preview.commissionMinor, preview.currencyCode, locale)}</dd>
            </div>
            <div className="gifty-kv-row">
              <dt>{t(preview.kind === 'partner_cash' ? 'settlements.netPartner' : 'settlements.netMerchant')}</dt>
              <dd dir="ltr"><strong data-testid="preview-net">{money(preview.netMinor, preview.currencyCode, locale)}</strong></dd>
            </div>
          </dl>
          {preview.alreadyInSettlementCount > 0 ? (
            <p className="gifty-alert gifty-alert--info">{t('settlements.alreadyIn', { count: preview.alreadyInSettlementCount })}</p>
          ) : null}
          <h3>{t('settlements.approvalLines')}</h3>
          <LedgerLines lines={preview.approvalLedgerLines} currencyCode={preview.currencyCode} locale={locale} testId="preview-approval-lines" />
          <h3>{t('settlements.settleLines')}</h3>
          <LedgerLines lines={preview.settleLedgerLines} currencyCode={preview.currencyCode} locale={locale} testId="preview-settle-lines" />
          <div className="gifty-field">
            <label htmlFor="reason">{t('settlements.reason')}</label>
            <textarea id="reason" className="gifty-input" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <button
            type="button"
            className="gifty-btn"
            onClick={propose}
            disabled={busy !== null || preview.itemCount === 0 || reason.trim().length < 5}
            data-testid="propose"
          >
            {busy === 'propose' ? t('settlements.proposing') : t('settlements.propose')}
          </button>
        </div>
      ) : null}

      {error ? (
        <p className="gifty-alert gifty-alert--error" role="alert" data-testid="proposal-error">{error}</p>
      ) : null}
    </div>
  );
}
