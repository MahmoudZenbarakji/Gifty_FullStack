'use client';

import type { AdminProductDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi } from '@/lib/client';

function parseAmounts(raw: string): string[] {
  return raw
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function ProductManager({
  merchantId,
  products,
  canManage,
  locale,
}: {
  merchantId: string;
  products: readonly AdminProductDto[];
  canManage: boolean;
  locale: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [descriptionAr, setDescriptionAr] = useState('');
  const [descriptionEn, setDescriptionEn] = useState('');
  const [fixedAmounts, setFixedAmounts] = useState('1000000,2000000');
  const [allowCustom, setAllowCustom] = useState(true);
  const [minAmount, setMinAmount] = useState('500000');
  const [maxAmount, setMaxAmount] = useState('5000000');
  const [validityDays, setValidityDays] = useState('365');
  const [status, setStatus] = useState<'active' | 'suspended' | 'contract_ended'>('active');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setEditingId(null);
    setNameAr('');
    setNameEn('');
    setDescriptionAr('');
    setDescriptionEn('');
    setFixedAmounts('1000000,2000000');
    setAllowCustom(true);
    setMinAmount('500000');
    setMaxAmount('5000000');
    setValidityDays('365');
    setStatus('active');
  };

  const startEdit = (product: AdminProductDto) => {
    setEditingId(product.id);
    setNameAr(product.nameAr);
    setNameEn(product.nameEn);
    setDescriptionAr(product.descriptionAr ?? '');
    setDescriptionEn(product.descriptionEn ?? '');
    setFixedAmounts(product.fixedAmountsMinor.join(','));
    setAllowCustom(product.allowCustomAmount);
    setMinAmount(product.minAmountMinor);
    setMaxAmount(product.maxAmountMinor);
    setValidityDays(String(product.validityDays));
    setStatus(product.status);
    setMessage(null);
    setError(null);
  };

  async function submit() {
    if (!canManage) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const body = {
      nameAr: nameAr.trim(),
      nameEn: nameEn.trim(),
      descriptionAr: descriptionAr.trim() || null,
      descriptionEn: descriptionEn.trim() || null,
      fixedAmountsMinor: parseAmounts(fixedAmounts),
      allowCustomAmount: allowCustom,
      minAmountMinor: minAmount.trim(),
      maxAmountMinor: maxAmount.trim(),
      validityDays: Number.parseInt(validityDays, 10) || 365,
      status,
    };
    try {
      if (editingId) {
        await callApi<AdminProductDto>(`/api/bff/admin/products/${editingId}`, { method: 'PATCH', body });
        setMessage(t('productForm.updated'));
      } else {
        await callApi<AdminProductDto>(`/api/bff/admin/merchants/${merchantId}/products`, { body });
        setMessage(t('productForm.created'));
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

  return (
    <div className="gifty-stack" data-testid="product-manager">
      <div className="gifty-table-wrap">
        {products.length === 0 ? (
          <p className="gifty-muted">{t('merchantForm.productsEmpty')}</p>
        ) : (
          <table className="gifty-table">
            <thead>
              <tr>
                <th>{t('productForm.columns.name')}</th>
                <th>{t('productForm.columns.amounts')}</th>
                <th>{t('productForm.columns.validity')}</th>
                <th>{t('productForm.columns.status')}</th>
                {canManage ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.id}>
                  <td>{locale === 'ar' ? product.nameAr : product.nameEn}</td>
                  <td dir="ltr">
                    <code>{product.fixedAmountsMinor.join(', ') || '—'}</code>
                  </td>
                  <td>{t('productForm.days', { days: product.validityDays })}</td>
                  <td>{t(`tenantStatuses.${product.status}`)}</td>
                  {canManage ? (
                    <td>
                      <button type="button" className="gifty-btn gifty-btn--secondary" onClick={() => startEdit(product)}>
                        {t('productForm.edit')}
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
          data-testid="product-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <h3 style={{ margin: 0 }}>{editingId ? t('productForm.editTitle') : t('productForm.createTitle')}</h3>
          <div className="gifty-field">
            <label htmlFor="p-ar">{t('productForm.nameAr')}</label>
            <input id="p-ar" className="gifty-input" value={nameAr} onChange={(e) => setNameAr(e.target.value)} required />
          </div>
          <div className="gifty-field">
            <label htmlFor="p-en">{t('productForm.nameEn')}</label>
            <input id="p-en" className="gifty-input" value={nameEn} onChange={(e) => setNameEn(e.target.value)} required />
          </div>
          <div className="gifty-field">
            <label htmlFor="p-dar">{t('productForm.descriptionAr')}</label>
            <textarea id="p-dar" className="gifty-input" rows={2} value={descriptionAr} onChange={(e) => setDescriptionAr(e.target.value)} />
          </div>
          <div className="gifty-field">
            <label htmlFor="p-den">{t('productForm.descriptionEn')}</label>
            <textarea id="p-den" className="gifty-input" rows={2} value={descriptionEn} onChange={(e) => setDescriptionEn(e.target.value)} />
          </div>
          <div className="gifty-field">
            <label htmlFor="p-fixed">{t('productForm.fixedAmounts')}</label>
            <input id="p-fixed" className="gifty-input" dir="ltr" value={fixedAmounts} onChange={(e) => setFixedAmounts(e.target.value)} />
            <p className="gifty-muted">{t('productForm.fixedHint')}</p>
          </div>
          <label className="gifty-field" style={{ flexDirection: 'row', alignItems: 'center', gap: '0.5rem' }}>
            <input type="checkbox" checked={allowCustom} onChange={(e) => setAllowCustom(e.target.checked)} />
            <span>{t('productForm.allowCustom')}</span>
          </label>
          <div className="gifty-field">
            <label htmlFor="p-min">{t('productForm.minAmount')}</label>
            <input id="p-min" className="gifty-input" dir="ltr" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} required />
          </div>
          <div className="gifty-field">
            <label htmlFor="p-max">{t('productForm.maxAmount')}</label>
            <input id="p-max" className="gifty-input" dir="ltr" value={maxAmount} onChange={(e) => setMaxAmount(e.target.value)} required />
          </div>
          <div className="gifty-field">
            <label htmlFor="p-days">{t('productForm.validityDays')}</label>
            <input
              id="p-days"
              className="gifty-input"
              dir="ltr"
              type="number"
              min={1}
              value={validityDays}
              onChange={(e) => setValidityDays(e.target.value)}
            />
          </div>
          <div className="gifty-field">
            <label htmlFor="p-status">{t('productForm.status')}</label>
            <select
              id="p-status"
              className="gifty-input"
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
            >
              <option value="active">{t('tenantStatuses.active')}</option>
              <option value="suspended">{t('tenantStatuses.suspended')}</option>
              <option value="contract_ended">{t('tenantStatuses.contract_ended')}</option>
            </select>
          </div>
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
            <button type="submit" className="gifty-btn" disabled={busy} data-testid="product-submit">
              {busy
                ? editingId
                  ? t('productForm.saving')
                  : t('productForm.creating')
                : editingId
                  ? t('productForm.save')
                  : t('productForm.create')}
            </button>
            {editingId ? (
              <button type="button" className="gifty-btn gifty-btn--secondary" onClick={reset} disabled={busy}>
                {t('productForm.cancel')}
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
    </div>
  );
}
