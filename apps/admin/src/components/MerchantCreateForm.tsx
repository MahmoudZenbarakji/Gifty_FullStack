'use client';

import type { AdminMerchantDetailDto, CatalogCategoryDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi } from '@/lib/client';

export function MerchantCreateForm({ categories }: { categories: readonly CatalogCategoryDto[] }) {
  const t = useTranslations();
  const router = useRouter();
  const [slug, setSlug] = useState('');
  const [legalName, setLegalName] = useState('');
  const [displayNameAr, setDisplayNameAr] = useState('');
  const [displayNameEn, setDisplayNameEn] = useState('');
  const [category, setCategory] = useState('');
  const [brandColor, setBrandColor] = useState('#0F7C77');
  const [commissionBps, setCommissionBps] = useState('500');
  const [status, setStatus] = useState<'active' | 'suspended' | 'contract_ended'>('active');
  const [branchCode, setBranchCode] = useState('');
  const [branchNameAr, setBranchNameAr] = useState('');
  const [branchNameEn, setBranchNameEn] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const includeBranch = branchCode.trim() !== '';
    try {
      const created = await callApi<AdminMerchantDetailDto>('/api/bff/admin/merchants', {
        body: {
          slug: slug.trim().toLowerCase(),
          legalName: legalName.trim(),
          displayNameAr: displayNameAr.trim(),
          displayNameEn: displayNameEn.trim(),
          category: category || null,
          brandColor: brandColor.trim() || null,
          commissionBps: Number.parseInt(commissionBps, 10) || 0,
          status,
          ...(includeBranch
            ? {
                branch: {
                  code: branchCode.trim(),
                  nameAr: branchNameAr.trim() || displayNameAr.trim(),
                  nameEn: branchNameEn.trim() || displayNameEn.trim(),
                  city: city.trim() || 'Damascus',
                  address: address.trim() || undefined,
                },
              }
            : {}),
        },
      });
      router.push(`/merchants/${created.id}`);
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
      setBusy(false);
    }
  }

  return (
    <form
      className="gifty-stack"
      data-testid="merchant-create-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="gifty-field">
        <label htmlFor="m-slug">{t('merchantForm.slug')}</label>
        <input id="m-slug" className="gifty-input" dir="ltr" value={slug} onChange={(e) => setSlug(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="m-legal">{t('merchantForm.legalName')}</label>
        <input id="m-legal" className="gifty-input" value={legalName} onChange={(e) => setLegalName(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="m-ar">{t('merchantForm.displayNameAr')}</label>
        <input id="m-ar" className="gifty-input" value={displayNameAr} onChange={(e) => setDisplayNameAr(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="m-en">{t('merchantForm.displayNameEn')}</label>
        <input id="m-en" className="gifty-input" value={displayNameEn} onChange={(e) => setDisplayNameEn(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="m-cat">{t('merchantForm.category')}</label>
        <select id="m-cat" className="gifty-input" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">{t('merchantForm.noCategory')}</option>
          {categories
            .filter((row) => row.status === 'active')
            .map((row) => (
              <option key={row.id} value={row.slug}>
                {row.nameEn} / {row.nameAr}
              </option>
            ))}
        </select>
      </div>
      <div className="gifty-field">
        <label htmlFor="m-color">{t('merchantForm.brandColor')}</label>
        <input id="m-color" className="gifty-input" dir="ltr" value={brandColor} onChange={(e) => setBrandColor(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="m-bps">{t('merchantForm.commissionBps')}</label>
        <input
          id="m-bps"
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
        <label htmlFor="m-status">{t('merchantForm.status')}</label>
        <select
          id="m-status"
          className="gifty-input"
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
        >
          <option value="active">{t('tenantStatuses.active')}</option>
          <option value="suspended">{t('tenantStatuses.suspended')}</option>
          <option value="contract_ended">{t('tenantStatuses.contract_ended')}</option>
        </select>
      </div>

      <h3 style={{ margin: 0 }}>{t('merchantForm.branchTitle')}</h3>
      <div className="gifty-field">
        <label htmlFor="b-code">{t('merchantForm.branchCode')}</label>
        <input id="b-code" className="gifty-input" dir="ltr" value={branchCode} onChange={(e) => setBranchCode(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="b-ar">{t('merchantForm.branchNameAr')}</label>
        <input id="b-ar" className="gifty-input" value={branchNameAr} onChange={(e) => setBranchNameAr(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="b-en">{t('merchantForm.branchNameEn')}</label>
        <input id="b-en" className="gifty-input" value={branchNameEn} onChange={(e) => setBranchNameEn(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="b-city">{t('merchantForm.city')}</label>
        <input id="b-city" className="gifty-input" value={city} onChange={(e) => setCity(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="b-address">{t('merchantForm.address')}</label>
        <input id="b-address" className="gifty-input" value={address} onChange={(e) => setAddress(e.target.value)} />
      </div>

      {error ? (
        <p className="gifty-alert gifty-alert--error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="gifty-btn" disabled={busy} data-testid="merchant-create-submit">
        {busy ? t('merchantForm.creating') : t('merchantForm.create')}
      </button>
    </form>
  );
}
