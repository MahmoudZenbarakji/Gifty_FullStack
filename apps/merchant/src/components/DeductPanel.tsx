'use client';

import type { DeductionReceiptDto, MerchantBranchDto, MerchantCardLookupDto } from '@gifty/contracts';
import { parseMajorToMinor } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from '@/i18n/navigation';
import { ApiCallError, callApi, newIdempotencyKey } from '@/lib/client';
import { dateTime, money } from '@/lib/format';
import { QrScanButton } from './QrScanButton';

export function DeductPanel({ locale, fixedBranchId }: { locale: string; fixedBranchId: string | null }) {
  const t = useTranslations('deduct');
  const [code, setCode] = useState('');
  const [lookup, setLookup] = useState<MerchantCardLookupDto | null>(null);
  const [amountText, setAmountText] = useState('');
  const [reference, setReference] = useState('');
  const [branches, setBranches] = useState<MerchantBranchDto[]>([]);
  const [branchId, setBranchId] = useState('');
  const [receipt, setReceipt] = useState<DeductionReceiptDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One idempotency key per distinct attempt: a double press or a retry after a dropped
  // connection re-sends the same key, so the API can never apply the deduction twice.
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => {
    if (fixedBranchId) return;
    callApi<{ items: MerchantBranchDto[] }>('/api/bff/merchant/branches')
      .then((res) => setBranches(res.items))
      .catch(() => setBranches([]));
  }, [fixedBranchId]);

  function describe(err: unknown): string {
    const key = err instanceof ApiCallError ? err.code : 'generic';
    return t.has(`errors.${key}`) ? t(`errors.${key}`) : t('errors.generic');
  }

  function reset() {
    setCode('');
    setLookup(null);
    setAmountText('');
    setReference('');
    setReceipt(null);
    setError(null);
    attempt.current = null;
  }

  async function runLookup(value: string) {
    setBusy(true);
    setError(null);
    setLookup(null);
    attempt.current = null;
    try {
      setLookup(await callApi<MerchantCardLookupDto>('/api/bff/merchant/cards/lookup', { body: { code: value } }));
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  function onLookup(event: FormEvent) {
    event.preventDefault();
    void runLookup(code);
  }

  const amountMinor = parseMajorToMinor(amountText);
  const effectiveBranch = fixedBranchId ?? branchId;
  const overBalance =
    amountMinor !== null && lookup?.balanceMinor !== undefined && BigInt(amountMinor) > BigInt(lookup.balanceMinor);
  const canDeduct =
    lookup?.state === 'valid' &&
    lookup.canDeduct === true &&
    amountMinor !== null &&
    BigInt(amountMinor) > 0n &&
    !overBalance &&
    effectiveBranch !== '' &&
    !busy;

  async function deduct() {
    if (!canDeduct || !lookup?.cardId || amountMinor === null) return;
    const fingerprint = [lookup.cardId, amountMinor, reference.trim(), effectiveBranch].join('|');
    if (attempt.current?.fingerprint !== fingerprint) {
      attempt.current = { fingerprint, key: newIdempotencyKey('deduct') };
    }
    setBusy(true);
    setError(null);
    try {
      setReceipt(
        await callApi<DeductionReceiptDto>(`/api/bff/merchant/cards/${lookup.cardId}/deduct`, {
          body: {
            amountMinor,
            ...(reference.trim() ? { reference: reference.trim() } : {}),
            ...(fixedBranchId ? {} : { branchId: effectiveBranch }),
          },
          idempotencyKey: attempt.current.key,
        }),
      );
    } catch (err) {
      setError(describe(err));
      if (err instanceof ApiCallError && err.status === 409) {
        attempt.current = null;
        void callApi<MerchantCardLookupDto>('/api/bff/merchant/cards/lookup', { body: { code } })
          .then(setLookup)
          .catch(() => undefined);
      }
    } finally {
      setBusy(false);
    }
  }

  if (receipt) {
    return (
      <div className="gifty-stack" data-testid="deduct-success">
        <p className="gifty-alert gifty-alert--success" role="status">
          <strong>{t('success')}</strong>
          <br />
          {t('successSummary', {
            amount: money(receipt.amountMinor, receipt.currencyCode, locale),
            balance: money(receipt.balanceAfterMinor, receipt.currencyCode, locale),
          })}
        </p>
        <p className="gifty-muted" dir="ltr">{receipt.receiptNumber}</p>
        <div className="gifty-row">
          <Link className="gifty-btn" href={`/receipts/${receipt.deductionId}`}>{t('openReceipt')}</Link>
          <button className="gifty-btn gifty-btn--secondary" type="button" onClick={reset}>{t('next')}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="gifty-stack">
      <form className="gifty-stack" onSubmit={onLookup}>
        <div className="gifty-field">
          <label htmlFor="card-code">{t('code')}</label>
          <input
            id="card-code"
            className="gifty-input gifty-input--code"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setLookup(null);
              setError(null);
              attempt.current = null;
            }}
            required
          />
        </div>
        <div className="gifty-row">
          <button className="gifty-btn" type="submit" disabled={busy || code.trim().length < 8}>
            {busy && !lookup ? t('looking') : t('lookup')}
          </button>
          <QrScanButton
            onDetected={(value) => {
              setCode(value);
              void runLookup(value);
            }}
          />
        </div>
      </form>

      {lookup && lookup.state !== 'valid' ? (
        <p className="gifty-alert gifty-alert--error" role="status" data-testid="lookup-state">
          {t(`states.${lookup.state}`)}
        </p>
      ) : null}

      {lookup?.state === 'valid' && lookup.balanceMinor !== undefined && lookup.currencyCode ? (
        <section className="gifty-card" aria-live="polite" data-testid="lookup-result">
          <p className="gifty-muted">{t('balance')}</p>
          <p className="gifty-amount" data-testid="lookup-balance">
            {money(lookup.balanceMinor, lookup.currencyCode, locale)}
          </p>
          <dl className="gifty-kv">
            <div className="gifty-kv-row"><dt>{t('card')}</dt><dd dir="ltr">{lookup.maskedCode}</dd></div>
            {lookup.faceValueMinor ? (
              <div className="gifty-kv-row"><dt>{t('faceValue')}</dt><dd>{money(lookup.faceValueMinor, lookup.currencyCode, locale)}</dd></div>
            ) : null}
            {lookup.expiresAt ? <div className="gifty-kv-row"><dt>{t('expires')}</dt><dd>{dateTime(lookup.expiresAt, locale)}</dd></div> : null}
          </dl>

          <div className="gifty-stack">
            {!fixedBranchId ? (
              <div className="gifty-field">
                <label htmlFor="branch">{t('branch')}</label>
                <select id="branch" className="gifty-input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                  <option value="">{t('chooseBranch')}</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{locale === 'ar' ? b.nameAr : b.nameEn}</option>
                  ))}
                </select>
              </div>
            ) : null}
            <div className="gifty-field">
              <label htmlFor="amount">{t('amount')}</label>
              <input
                id="amount"
                className="gifty-input"
                dir="ltr"
                inputMode="decimal"
                autoComplete="off"
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
              />
              <button
                type="button"
                className="gifty-chip"
                onClick={() => setAmountText(minorToMajorInput(lookup.balanceMinor ?? '0'))}
              >
                {t('useAll')}
              </button>
            </div>
            <div className="gifty-field">
              <label htmlFor="reference">{t('reference')}</label>
              <input
                id="reference"
                className="gifty-input"
                dir="auto"
                maxLength={64}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
            {amountText && amountMinor === null ? <p className="gifty-alert gifty-alert--error" role="alert">{t('invalidAmount')}</p> : null}
            {overBalance ? <p className="gifty-alert gifty-alert--error" role="alert" data-testid="over-balance">{t('errors.INSUFFICIENT_BALANCE')}</p> : null}
            <button className="gifty-btn gifty-btn--block" type="button" disabled={!canDeduct} onClick={deduct} data-testid="deduct-submit">
              {busy ? t('deducting') : t('deduct')}
            </button>
          </div>
        </section>
      ) : null}

      {error ? <p className="gifty-alert gifty-alert--error" role="alert">{error}</p> : null}
    </div>
  );
}

function minorToMajorInput(minor: string): string {
  const value = BigInt(minor);
  const whole = value / 100n;
  const cents = value % 100n;
  return cents === 0n ? whole.toString() : `${whole}.${cents.toString().padStart(2, '0')}`;
}
