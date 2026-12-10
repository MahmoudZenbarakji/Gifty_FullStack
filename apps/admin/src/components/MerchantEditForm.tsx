'use client';

import type { AdminMerchantDetailDto, CatalogCategoryDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi } from '@/lib/client';

export function MerchantEditForm({
  merchant,
  categories,
  canManage,
}: {
  merchant: AdminMerchantDetailDto;
  categories: readonly CatalogCategoryDto[];
  canManage: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [legalName, setLegalName] = useState(merchant.legalName);
  const [displayNameAr, setDisplayNameAr] = useState(merchant.displayNameAr);
  const [displayNameEn, setDisplayNameEn] = useState(merchant.displayNameEn);
  const [category, setCategory] = useState(merchant.category ?? '');
  const [brandColor, setBrandColor] = useState(merchant.brandColor ?? '');
  const [commissionBps, setCommissionBps] = useState(String(merchant.commissionBps));
  const [status, setStatus] = useState(merchant.status);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!canManage) {
    return <p className="gifty-muted">{t('merchantsPage.noManage')}</p>;
  }

  async function submit() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await callApi<AdminMerchantDetailDto>(`/api/bff/admin/merchants/${merchant.id}`, {
        method: 'PATCH',
        body: {
          legalName: legalName.trim(),
          displayNameAr: displayNameAr.trim(),
          displayNameEn: displayNameEn.trim(),
          category: category || null,
          brandColor: brandColor.trim() || null,
          commissionBps: Number.parseInt(commissionBps, 10) || 0,
          status,
        },
      });
      setMessage(t('merchantForm.updated'));
      router.refresh();
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="gifty-stack"
      data-testid="merchant-edit-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p className="gifty-muted">
        <code dir="ltr">{merchant.slug}</code>
      </p>
      <div className="gifty-field">
        <label htmlFor="edit-legal">{t('merchantForm.legalName')}</label>
        <input id="edit-legal" className="gifty-input" value={legalName} onChange={(e) => setLegalName(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="edit-ar">{t('merchantForm.displayNameAr')}</label>
        <input id="edit-ar" className="gifty-input" value={displayNameAr} onChange={(e) => setDisplayNameAr(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="edit-en">{t('merchantForm.displayNameEn')}</label>
        <input id="edit-en" className="gifty-input" value={displayNameEn} onChange={(e) => setDisplayNameEn(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="edit-cat">{t('merchantForm.category')}</label>
        <select id="edit-cat" className="gifty-input" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">{t('merchantForm.noCategory')}</option>
          {categories.map((row) => (
            <option key={row.id} value={row.slug}>
              {row.nameEn} / {row.nameAr}
            </option>
          ))}
        </select>
      </div>
      <div className="gifty-field">
        <label htmlFor="edit-color">{t('merchantForm.brandColor')}</label>
        <input id="edit-color" className="gifty-input" dir="ltr" value={brandColor} onChange={(e) => setBrandColor(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="edit-bps">{t('merchantForm.commissionBps')}</label>
        <input
          id="edit-bps"
          className="gifty-input"
          dir="ltr"
          type="number"
          min={0}
          max={9999}
          value={commissionBps}
          onChange={(e) => setCommissionBps(e.target.value)}
        />
      </div>
      <div className="gifty-field">
        <label htmlFor="edit-status">{t('merchantForm.status')}</label>
        <select
          id="edit-status"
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
      <button type="submit" className="gifty-btn" disabled={busy} data-testid="merchant-save">
        {busy ? t('merchantForm.saving') : t('merchantForm.save')}
      </button>
    </form>
  );
}
