'use client';

import type { PartnerLookupDto, RedeemResultDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { ApiCallError, callApi, newIdempotencyKey } from '@/lib/client';
import { dateTime, money } from '@/lib/format';

export function RedeemPanel({ locale }: { locale: string }) {
  const t = useTranslations('redeem');
  const [code, setCode] = useState('');
  const [lookup, setLookup] = useState<PartnerLookupDto | null>(null);
  const [result, setResult] = useState<RedeemResultDto | null>(null);
  const [redeemKey, setRedeemKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function describe(err: unknown): string {
    const key = err instanceof ApiCallError ? err.code : 'generic';
    return t.has(`errors.${key}`) ? t(`errors.${key}`) : t('errors.generic');
  }

  function reset() {
    setCode('');
    setLookup(null);
    setResult(null);
    setRedeemKey(null);
    setError(null);
  }

  async function doLookup(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setLookup(null);
    try {
      const found = await callApi<PartnerLookupDto>('/api/bff/partner/payment-codes/lookup', { body: { code } });
      setLookup(found);
      setRedeemKey(found.state === 'pending' ? newIdempotencyKey('redeem') : null);
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  async function redeem() {
    if (!lookup?.paymentCodeId || !redeemKey) return;
    setBusy(true);
    setError(null);
    try {
      setResult(
        await callApi<RedeemResultDto>(`/api/bff/partner/payment-codes/${lookup.paymentCodeId}/redeem`, {
          body: {},
          idempotencyKey: redeemKey,
        }),
      );
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="gifty-stack">
        <p className="gifty-alert gifty-alert--success" role="status" data-testid="redeem-success">
          <strong>{t('success')}</strong>
          <br />
          {t('successOrder', { number: result.orderNumber, amount: money(result.amountMinor, result.currencyCode, locale) })}
        </p>
        <button className="gifty-btn gifty-btn--secondary" type="button" onClick={reset}>{t('clear')}</button>
      </div>
    );
  }

  return (
    <div className="gifty-stack">
      <form className="gifty-stack" onSubmit={doLookup}>
        <div className="gifty-field">
          <label htmlFor="payment-code">{t('code')}</label>
          <input
            id="payment-code"
            className="gifty-input gifty-input--code"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setLookup(null);
              setRedeemKey(null);
            }}
            required
          />
        </div>
        <button className="gifty-btn gifty-btn--block" type="submit" disabled={busy || code.trim().length < 6}>
          {busy && !lookup ? t('looking') : t('lookup')}
        </button>
      </form>

      {lookup && lookup.state !== 'pending' ? (
        <p className="gifty-alert gifty-alert--error" role="status">{t(`states.${lookup.state}`)}</p>
      ) : null}

      {lookup?.state === 'pending' && lookup.amountMinor && lookup.currencyCode ? (
        <section className="gifty-card" aria-live="polite" data-testid="lookup-result">
          <p className="gifty-muted">{t('amount')}</p>
          <p className="gifty-amount" data-testid="lookup-amount">{money(lookup.amountMinor, lookup.currencyCode, locale)}</p>
          <dl className="gifty-kv">
            <div className="gifty-kv-row"><dt>{t('order')}</dt><dd>{lookup.orderNumber}</dd></div>
            <div className="gifty-kv-row"><dt>{t('merchant')}</dt><dd>{locale === 'ar' ? lookup.merchantNameAr : lookup.merchantNameEn}</dd></div>
            <div className="gifty-kv-row"><dt>{t('customer')}</dt><dd dir="auto">{lookup.customerMaskedName}</dd></div>
            {lookup.expiresAt ? <div className="gifty-kv-row"><dt>{t('expires')}</dt><dd>{dateTime(lookup.expiresAt, locale)}</dd></div> : null}
          </dl>
          <button className="gifty-btn gifty-btn--block" type="button" disabled={busy} onClick={redeem}>
            {busy ? t('redeeming') : t('redeem')}
          </button>
        </section>
      ) : null}

      {error ? <p className="gifty-alert gifty-alert--error" role="alert">{error}</p> : null}
    </div>
  );
}
