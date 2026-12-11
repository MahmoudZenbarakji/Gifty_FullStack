'use client';

import type { AdminPartnerDetailDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi } from '@/lib/client';

export function PartnerCreateForm() {
  const t = useTranslations();
  const router = useRouter();
  const [slug, setSlug] = useState('');
  const [legalName, setLegalName] = useState('');
  const [displayNameAr, setDisplayNameAr] = useState('');
  const [displayNameEn, setDisplayNameEn] = useState('');
  const [commissionBps, setCommissionBps] = useState('200');
  const [dailyCashLimitMinor, setDailyCashLimitMinor] = useState('500000000');
  const [totalCashLimitMinor, setTotalCashLimitMinor] = useState('5000000000');
  const [status, setStatus] = useState<'active' | 'suspended' | 'contract_ended'>('active');
  const [shopCode, setShopCode] = useState('');
  const [shopNameAr, setShopNameAr] = useState('');
  const [shopNameEn, setShopNameEn] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [openingHours, setOpeningHours] = useState('09:00-21:00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const includeShop = shopCode.trim() !== '';
    try {
      const created = await callApi<AdminPartnerDetailDto>('/api/bff/admin/partners', {
        body: {
          slug: slug.trim().toLowerCase(),
          legalName: legalName.trim(),
          displayNameAr: displayNameAr.trim(),
          displayNameEn: displayNameEn.trim(),
          commissionBps: Number.parseInt(commissionBps, 10) || 0,
          dailyCashLimitMinor: dailyCashLimitMinor.trim() || '0',
          totalCashLimitMinor: totalCashLimitMinor.trim() || '0',
          status,
          ...(includeShop
            ? {
                shop: {
                  code: shopCode.trim(),
                  nameAr: shopNameAr.trim() || displayNameAr.trim(),
                  nameEn: shopNameEn.trim() || displayNameEn.trim(),
                  city: city.trim() || 'Damascus',
                  address: address.trim() || undefined,
                  openingHours: openingHours.trim() || undefined,
                },
              }
            : {}),
        },
      });
      router.push(`/partners/${created.id}`);
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
      setBusy(false);
    }
  }

  return (
    <form
      className="gifty-stack"
      data-testid="partner-create-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="gifty-field">
        <label htmlFor="p-slug">{t('partnerForm.slug')}</label>
        <input id="p-slug" className="gifty-input" dir="ltr" value={slug} onChange={(e) => setSlug(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-legal">{t('partnerForm.legalName')}</label>
        <input id="p-legal" className="gifty-input" value={legalName} onChange={(e) => setLegalName(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-ar">{t('partnerForm.displayNameAr')}</label>
        <input id="p-ar" className="gifty-input" value={displayNameAr} onChange={(e) => setDisplayNameAr(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-en">{t('partnerForm.displayNameEn')}</label>
        <input id="p-en" className="gifty-input" value={displayNameEn} onChange={(e) => setDisplayNameEn(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-commission">{t('partnerForm.commissionBps')}</label>
        <input
          id="p-commission"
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
        <label htmlFor="p-daily">{t('partnerForm.dailyCashLimit')}</label>
        <input
          id="p-daily"
          className="gifty-input"
          dir="ltr"
          value={dailyCashLimitMinor}
          onChange={(e) => setDailyCashLimitMinor(e.target.value)}
        />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-total">{t('partnerForm.totalCashLimit')}</label>
        <input
          id="p-total"
          className="gifty-input"
          dir="ltr"
          value={totalCashLimitMinor}
          onChange={(e) => setTotalCashLimitMinor(e.target.value)}
        />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-status">{t('partnerForm.status')}</label>
        <select id="p-status" className="gifty-input" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="active">{t('tenantStatuses.active')}</option>
          <option value="suspended">{t('tenantStatuses.suspended')}</option>
          <option value="contract_ended">{t('tenantStatuses.contract_ended')}</option>
        </select>
      </div>
      <h3 style={{ margin: 0 }}>{t('partnerForm.shopTitle')}</h3>
      <div className="gifty-field">
        <label htmlFor="p-shop-code">{t('partnerForm.shopCode')}</label>
        <input id="p-shop-code" className="gifty-input" dir="ltr" value={shopCode} onChange={(e) => setShopCode(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-shop-ar">{t('partnerForm.shopNameAr')}</label>
        <input id="p-shop-ar" className="gifty-input" value={shopNameAr} onChange={(e) => setShopNameAr(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-shop-en">{t('partnerForm.shopNameEn')}</label>
        <input id="p-shop-en" className="gifty-input" value={shopNameEn} onChange={(e) => setShopNameEn(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-city">{t('partnerForm.city')}</label>
        <input id="p-city" className="gifty-input" value={city} onChange={(e) => setCity(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-address">{t('partnerForm.address')}</label>
        <input id="p-address" className="gifty-input" value={address} onChange={(e) => setAddress(e.target.value)} />
      </div>
      <div className="gifty-field">
        <label htmlFor="p-hours">{t('partnerForm.openingHours')}</label>
        <input id="p-hours" className="gifty-input" dir="ltr" value={openingHours} onChange={(e) => setOpeningHours(e.target.value)} />
      </div>
      {error ? <p className="gifty-alert gifty-alert--error">{error}</p> : null}
      <button type="submit" className="gifty-btn" disabled={busy}>
        {busy ? t('partnerForm.creating') : t('partnerForm.create')}
      </button>
    </form>
  );
}
