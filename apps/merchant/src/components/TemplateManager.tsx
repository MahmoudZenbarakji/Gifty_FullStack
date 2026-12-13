'use client';

import type { MerchantProductDto } from '@gifty/contracts';
import { formatMinorAmount, parseMajorToMinor } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi } from '@/lib/client';

function minorToMajorInput(minor: string): string {
  const value = BigInt(minor);
  const whole = value / 100n;
  const fraction = value % 100n;
  if (fraction === 0n) return whole.toString();
  return `${whole}.${fraction.toString().padStart(2, '0').replace(/0+$/, '')}`;
}

function parseMajorList(raw: string): string[] | null {
  const parts = raw
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return [];
  const minors: string[] = [];
  for (const part of parts) {
    const minor = parseMajorToMinor(part);
    if (!minor) return null;
    minors.push(minor);
  }
  return minors;
}

export function TemplateManager({
  products,
  currencyCode,
  locale,
  canManage,
}: {
  products: readonly MerchantProductDto[];
  currencyCode: string;
  locale: string;
  canManage: boolean;
}) {
  const t = useTranslations('templates');
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [fixedAmounts, setFixedAmounts] = useState('10000,25000,50000');
  const [allowCustom, setAllowCustom] = useState(false);
  const [minAmount, setMinAmount] = useState('5000');
  const [maxAmount, setMaxAmount] = useState('100000');
  const [validityDays, setValidityDays] = useState('365');
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setEditingId(null);
    setNameAr('');
    setNameEn('');
    setFixedAmounts('10000,25000,50000');
    setAllowCustom(false);
    setMinAmount('5000');
    setMaxAmount('100000');
    setValidityDays('365');
    setActive(true);
  };

  const startEdit = (product: MerchantProductDto) => {
    setEditingId(product.id);
    setNameAr(product.nameAr);
    setNameEn(product.nameEn);
    setFixedAmounts(product.fixedAmountsMinor.map(minorToMajorInput).join(', '));
    setAllowCustom(product.allowCustomAmount);
    setMinAmount(minorToMajorInput(product.minAmountMinor));
    setMaxAmount(minorToMajorInput(product.maxAmountMinor));
    setValidityDays(String(product.validityDays));
    setActive(product.status === 'active');
    setMessage(null);
    setError(null);
  };

  async function submit() {
    if (!canManage) return;
    setBusy(true);
    setError(null);
    setMessage(null);

    const fixedAmountsMinor = parseMajorList(fixedAmounts);
    const minAmountMinor = parseMajorToMinor(minAmount);
    const maxAmountMinor = parseMajorToMinor(maxAmount);
    if (fixedAmountsMinor === null || !minAmountMinor || !maxAmountMinor) {
      setError(t('errors.INVALID_AMOUNT'));
      setBusy(false);
      return;
    }
    if (!allowCustom && fixedAmountsMinor.length === 0) {
      setError(t('errors.VALIDATION_FAILED'));
      setBusy(false);
      return;
    }

    const body = {
      nameAr: nameAr.trim(),
      nameEn: nameEn.trim(),
      fixedAmountsMinor,
      allowCustomAmount: allowCustom,
      minAmountMinor,
      maxAmountMinor,
      validityDays: Number.parseInt(validityDays, 10) || 365,
      status: active ? ('active' as const) : ('suspended' as const),
    };

    try {
      if (editingId) {
        await callApi<MerchantProductDto>(`/api/bff/merchant/products/${editingId}`, {
          method: 'PATCH',
          body,
        });
        setMessage(t('form.updated'));
      } else {
        await callApi<MerchantProductDto>('/api/bff/merchant/products', { body });
        setMessage(t('form.created'));
      }
      reset();
      router.refresh();
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  const amountsLabel = (product: MerchantProductDto) => {
    if (product.fixedAmountsMinor.length === 0) {
      return allowCustomLabel(product);
    }
    const tiers = product.fixedAmountsMinor
      .map((minor) => formatMinorAmount(minor, currencyCode, locale === 'ar' ? 'ar' : 'en'))
      .join(' · ');
    return product.allowCustomAmount ? `${tiers} + ${allowCustomLabel(product)}` : tiers;
  };

  function allowCustomLabel(product: MerchantProductDto): string {
    return t('form.customRange', {
      min: formatMinorAmount(product.minAmountMinor, currencyCode, locale === 'ar' ? 'ar' : 'en'),
      max: formatMinorAmount(product.maxAmountMinor, currencyCode, locale === 'ar' ? 'ar' : 'en'),
    });
  }

  return (
    <div className="gifty-stack" data-testid="template-manager">
      <div className="gifty-table-wrap">
        {products.length === 0 ? (
          <p className="gifty-muted">{t('empty')}</p>
        ) : (
          <table className="gifty-table">
            <thead>
              <tr>
                <th>{t('columns.name')}</th>
                <th>{t('columns.amounts')}</th>
                <th>{t('columns.validity')}</th>
                <th>{t('columns.status')}</th>
                {canManage ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.id} data-testid={`template-row-${product.id}`}>
                  <td>{locale === 'ar' ? product.nameAr : product.nameEn}</td>
                  <td>{amountsLabel(product)}</td>
                  <td>{t('form.days', { days: product.validityDays })}</td>
                  <td>{product.status === 'active' ? t('status.active') : t('status.inactive')}</td>
                  {canManage ? (
                    <td>
                      <button
                        type="button"
                        className="gifty-btn gifty-btn--secondary"
                        onClick={() => startEdit(product)}
                      >
                        {t('form.edit')}
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {canManage ? (
        <form
          className="gifty-stack"
          data-testid="template-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <h3 style={{ margin: 0 }}>{editingId ? t('form.editTitle') : t('form.createTitle')}</h3>
          <div className="gifty-field">
            <label htmlFor="tpl-ar">{t('form.nameAr')}</label>
            <input
              id="tpl-ar"
              className="gifty-input"
              value={nameAr}
              onChange={(e) => setNameAr(e.target.value)}
              required
            />
          </div>
          <div className="gifty-field">
            <label htmlFor="tpl-en">{t('form.nameEn')}</label>
            <input
              id="tpl-en"
              className="gifty-input"
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              required
            />
          </div>
          <div className="gifty-field">
            <label htmlFor="tpl-fixed">{t('form.fixedAmounts')}</label>
            <input
              id="tpl-fixed"
              className="gifty-input"
              dir="ltr"
              value={fixedAmounts}
              onChange={(e) => setFixedAmounts(e.target.value)}
              placeholder="10000, 25000, 50000"
            />
            <p className="gifty-muted">{t('form.fixedHint')}</p>
          </div>
          <label className="gifty-field" style={{ flexDirection: 'row', alignItems: 'center', gap: '0.5rem' }}>
            <input type="checkbox" checked={allowCustom} onChange={(e) => setAllowCustom(e.target.checked)} />
            <span>{t('form.allowCustom')}</span>
          </label>
          <div className="gifty-field">
            <label htmlFor="tpl-min">{t('form.minAmount')}</label>
            <input
              id="tpl-min"
              className="gifty-input"
              dir="ltr"
              value={minAmount}
              onChange={(e) => setMinAmount(e.target.value)}
              required
            />
          </div>
          <div className="gifty-field">
            <label htmlFor="tpl-max">{t('form.maxAmount')}</label>
            <input
              id="tpl-max"
              className="gifty-input"
              dir="ltr"
              value={maxAmount}
              onChange={(e) => setMaxAmount(e.target.value)}
              required
            />
          </div>
          <div className="gifty-field">
            <label htmlFor="tpl-days">{t('form.validityDays')}</label>
            <input
              id="tpl-days"
              className="gifty-input"
              dir="ltr"
              type="number"
              min={1}
              value={validityDays}
              onChange={(e) => setValidityDays(e.target.value)}
            />
          </div>
          <label className="gifty-field" style={{ flexDirection: 'row', alignItems: 'center', gap: '0.5rem' }}>
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span>{t('form.active')}</span>
          </label>
          {error ? (
            <p className="gifty-alert gifty-alert--error" role="alert">
              {error}
            </p>
          ) : null}
          {message ? (
            <p className="gifty-alert gifty-alert--success" role="status">
              {message}
            </p>
          ) : null}
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button type="submit" className="gifty-btn" disabled={busy} data-testid="template-submit">
              {busy
                ? editingId
                  ? t('form.saving')
                  : t('form.creating')
                : editingId
                  ? t('form.save')
                  : t('form.create')}
            </button>
            {editingId ? (
              <button type="button" className="gifty-btn gifty-btn--secondary" onClick={reset} disabled={busy}>
                {t('form.cancel')}
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
    </div>
  );
}
