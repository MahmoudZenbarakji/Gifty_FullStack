'use client';

import type {
  ExceptionReasonKind,
  MerchantExceptionIssueDto,
  MerchantProductDto,
} from '@gifty/contracts';
import { parseMajorToMinor } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { ApiCallError, callApi, newIdempotencyKey } from '@/lib/client';
import { dateTime, money } from '@/lib/format';

export function ExceptionIssuePanel({
  products,
  currencyCode,
  locale,
  categorySlug,
}: {
  products: readonly MerchantProductDto[];
  currencyCode: string;
  locale: string;
  categorySlug: string | null;
}) {
  const t = useTranslations('templates.exception');
  const activeProducts = products.filter((product) => product.status === 'active');
  const [productId, setProductId] = useState(activeProducts[0]?.id ?? '');
  const [amountText, setAmountText] = useState('');
  const [phone, setPhone] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [reasonKind, setReasonKind] = useState<ExceptionReasonKind>('compensation');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<MerchantExceptionIssueDto | null>(null);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);

  const selected = activeProducts.find((product) => product.id === productId) ?? null;

  function describe(err: unknown): string {
    const key = err instanceof ApiCallError ? err.code : 'generic';
    return t.has(`errors.${key}`) ? t(`errors.${key}`) : t('errors.generic');
  }

  function pickTier(minor: string) {
    setAmountText((Number(BigInt(minor)) / 100).toString());
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!categorySlug) {
      setError(t('errors.CATEGORY_REQUIRED'));
      return;
    }
    const amountMinor = parseMajorToMinor(amountText);
    if (!amountMinor || !productId) {
      setError(t('errors.INVALID_AMOUNT'));
      return;
    }
    if (reason.trim().length < 10) {
      setError(t('errors.VALIDATION_FAILED'));
      return;
    }

    const fingerprint = `${productId}|${amountMinor}|${phone}|${reasonKind}|${reason}`;
    if (!attempt.current || attempt.current.fingerprint !== fingerprint) {
      attempt.current = { fingerprint, key: newIdempotencyKey('exc') };
    }

    setBusy(true);
    setError(null);
    try {
      const result = await callApi<MerchantExceptionIssueDto>('/api/bff/merchant/cards/exception-issue', {
        body: {
          productId,
          amountMinor,
          customerPhone: phone.trim(),
          customerDisplayName: displayName.trim() || undefined,
          reasonKind,
          reason: reason.trim(),
        },
        idempotencyKey: attempt.current.key,
      });
      setIssued(result);
      setAmountText('');
      setReason('');
      attempt.current = null;
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  if (issued) {
    return (
      <div className="gifty-stack" data-testid="exception-issued">
        <p className="gifty-alert gifty-alert--success" role="status">
          {t('success')}
        </p>
        <dl className="gifty-stack" style={{ gap: '0.5rem' }}>
          <div>
            <dt className="gifty-muted">{t('result.code')}</dt>
            <dd>
              <code dir="ltr" data-testid="exception-code">
                {issued.code}
              </code>
            </dd>
          </div>
          <div>
            <dt className="gifty-muted">{t('result.amount')}</dt>
            <dd>{money(issued.amountMinor, issued.currencyCode, locale)}</dd>
          </div>
          <div>
            <dt className="gifty-muted">{t('result.customer')}</dt>
            <dd dir="ltr">{issued.customerPhoneMasked}</dd>
          </div>
          <div>
            <dt className="gifty-muted">{t('result.category')}</dt>
            <dd>{issued.categorySlug ?? '—'}</dd>
          </div>
          <div>
            <dt className="gifty-muted">{t('result.expires')}</dt>
            <dd>{dateTime(issued.expiresAt, locale)}</dd>
          </div>
        </dl>
        <p className="gifty-muted">{t('result.onceHint')}</p>
        <button
          type="button"
          className="gifty-btn"
          data-testid="exception-next"
          onClick={() => setIssued(null)}
        >
          {t('next')}
        </button>
      </div>
    );
  }

  return (
    <form className="gifty-stack" data-testid="exception-form" onSubmit={(event) => void onSubmit(event)}>
      <p className="gifty-muted">{t('hint')}</p>
      {!categorySlug ? (
        <p className="gifty-alert gifty-alert--error" role="alert">
          {t('errors.CATEGORY_REQUIRED')}
        </p>
      ) : null}
      {activeProducts.length === 0 ? (
        <p className="gifty-muted">{t('noProducts')}</p>
      ) : (
        <>
          <div className="gifty-field">
            <label htmlFor="exc-product">{t('product')}</label>
            <select
              id="exc-product"
              className="gifty-input"
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                setAmountText('');
              }}
              required
            >
              {activeProducts.map((product) => (
                <option key={product.id} value={product.id}>
                  {locale === 'ar' ? product.nameAr : product.nameEn}
                </option>
              ))}
            </select>
          </div>
          {selected && selected.fixedAmountsMinor.length > 0 ? (
            <div className="gifty-stack" style={{ gap: '0.5rem' }}>
              <span className="gifty-muted">{t('tiers')}</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                {selected.fixedAmountsMinor.map((minor) => (
                  <button
                    key={minor}
                    type="button"
                    className="gifty-btn gifty-btn--secondary"
                    onClick={() => pickTier(minor)}
                  >
                    {money(minor, currencyCode, locale)}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="gifty-field">
            <label htmlFor="exc-amount">{t('amount')}</label>
            <input
              id="exc-amount"
              className="gifty-input"
              dir="ltr"
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              required
              inputMode="decimal"
            />
          </div>
          <div className="gifty-field">
            <label htmlFor="exc-phone">{t('phone')}</label>
            <input
              id="exc-phone"
              className="gifty-input"
              dir="ltr"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="09XXXXXXXX"
              required
            />
          </div>
          <div className="gifty-field">
            <label htmlFor="exc-name">{t('displayName')}</label>
            <input
              id="exc-name"
              className="gifty-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>
          <div className="gifty-field">
            <label htmlFor="exc-kind">{t('reasonKind')}</label>
            <select
              id="exc-kind"
              className="gifty-input"
              value={reasonKind}
              onChange={(e) => setReasonKind(e.target.value as ExceptionReasonKind)}
            >
              <option value="compensation">{t('kinds.compensation')}</option>
              <option value="in_store_gift">{t('kinds.in_store_gift')}</option>
              <option value="other">{t('kinds.other')}</option>
            </select>
          </div>
          <div className="gifty-field">
            <label htmlFor="exc-reason">{t('reason')}</label>
            <textarea
              id="exc-reason"
              className="gifty-input"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={10}
            />
            <p className="gifty-muted">{t('reasonHint')}</p>
          </div>
          {error ? (
            <p className="gifty-alert gifty-alert--error" role="alert">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            className="gifty-btn"
            disabled={busy || !categorySlug}
            data-testid="exception-submit"
          >
            {busy ? t('submitting') : t('submit')}
          </button>
        </>
      )}
    </form>
  );
}
