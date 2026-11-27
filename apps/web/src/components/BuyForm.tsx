'use client';

import type { ProductDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { ArrowIcon } from './Icons';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi, newIdempotencyKey } from '@/lib/client';
import { money } from '@/lib/format';

export function BuyForm({
  product,
  locale,
  signedIn,
  nextPath = '/',
}: {
  product: ProductDto;
  locale: string;
  signedIn: boolean;
  nextPath?: string;
}) {
  const t = useTranslations('buy');
  const router = useRouter();
  const [selected, setSelected] = useState<string | null>(product.fixedAmountsMinor[0] ?? null);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orderKey] = useState(() => newIdempotencyKey('order'));

  const customMinor = custom.trim() && /^\d+$/.test(custom.trim()) ? (BigInt(custom.trim()) * 100n).toString() : null;
  const amountMinor = custom.trim() ? customMinor : selected;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!amountMinor) return;
    if (!signedIn) {
      router.push(`/login?next=${encodeURIComponent(nextPath)}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const order = await callApi<{ id: string }>('/api/bff/orders', {
        body: { productId: product.id, amountMinor },
        idempotencyKey: `${orderKey}-${amountMinor}`,
      });
      router.push(`/orders/${order.id}`);
    } catch (err) {
      setError(err instanceof ApiCallError && err.status === 401 ? t('errors.signIn') : t('errors.generic'));
      setBusy(false);
    }
  }

  return (
    <form className="gw-form" onSubmit={submit}>
      <div className="gw-field">
        <span id={`amount-${product.id}`} className="gw-label">
          {t('heading')}
        </span>
        <div className="gw-amounts" role="group" aria-labelledby={`amount-${product.id}`}>
          {product.fixedAmountsMinor.map((value) => (
            <button
              key={value}
              type="button"
              className="gw-amount"
              aria-pressed={!custom.trim() && selected === value}
              onClick={() => {
                setSelected(value);
                setCustom('');
              }}
            >
              {money(value, product.currencyCode, locale)}
            </button>
          ))}
        </div>
      </div>
      {product.allowCustomAmount ? (
        <div className="gw-field">
          <label htmlFor={`custom-${product.id}`}>{t('custom')}</label>
          <input
            id={`custom-${product.id}`}
            className="gw-input"
            inputMode="numeric"
            dir="ltr"
            value={custom}
            onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))}
          />
          <span className="gw-hint">
            {t('range', {
              min: money(product.minAmountMinor, product.currencyCode, locale),
              max: money(product.maxAmountMinor, product.currencyCode, locale),
            })}
          </span>
        </div>
      ) : null}
      <div className="gw-total">
        <span>{t('total')}</span>
        <strong>{amountMinor ? money(amountMinor, product.currencyCode, locale) : '—'}</strong>
      </div>
      <span className="gw-hint">{t('validity', { days: product.validityDays })}</span>
      <button className="gw-btn gw-btn--block" type="submit" disabled={busy || !amountMinor}>
        {busy ? t('creating') : signedIn ? t('buy') : t('signInToContinue')}
        <ArrowIcon />
      </button>
      {error ? (
        <p className="gw-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
