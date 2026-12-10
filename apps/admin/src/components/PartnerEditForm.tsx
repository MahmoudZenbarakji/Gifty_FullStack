'use client';

import type { AdminPartnerDetailDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi } from '@/lib/client';

export function PartnerEditForm({
  partner,
  canManage,
}: {
  partner: AdminPartnerDetailDto;
  canManage: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [legalName, setLegalName] = useState(partner.legalName);
  const [displayNameAr, setDisplayNameAr] = useState(partner.displayNameAr);
  const [displayNameEn, setDisplayNameEn] = useState(partner.displayNameEn);
  const [commissionBps, setCommissionBps] = useState(String(partner.commissionBps));
  const [dailyCashLimitMinor, setDailyCashLimitMinor] = useState(partner.dailyCashLimitMinor);
  const [totalCashLimitMinor, setTotalCashLimitMinor] = useState(partner.totalCashLimitMinor);
  const [status, setStatus] = useState(partner.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function submit() {
    if (!canManage) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await callApi(`/api/bff/admin/partners/${partner.id}`, {
        method: 'PATCH',
        body: {
          legalName: legalName.trim(),
          displayNameAr: displayNameAr.trim(),
          displayNameEn: displayNameEn.trim(),
          commissionBps: Number.parseInt(commissionBps, 10) || 0,
          dailyCashLimitMinor: dailyCashLimitMinor.trim(),
          totalCashLimitMinor: totalCashLimitMinor.trim(),
          status,
        },
      });
      setMessage(t('partnerForm.updated'));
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
      data-testid="partner-edit-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="gifty-field">
        <label>{t('partnerForm.slug')}</label>
        <code dir="ltr">{partner.slug}</code>
      </div>
      <div className="gifty-field">
        <label htmlFor="pe-legal">{t('partnerForm.legalName')}</label>
        <input
          id="pe-legal"
          className="gifty-input"
          value={legalName}
          disabled={!canManage}
          onChange={(e) => setLegalName(e.target.value)}
          required
        />
      </div>
      <div className="gifty-field">
        <label htmlFor="pe-ar">{t('partnerForm.displayNameAr')}</label>
        <input
          id="pe-ar"
          className="gifty-input"
          value={displayNameAr}
          disabled={!canManage}
          onChange={(e) => setDisplayNameAr(e.target.value)}
          required
        />
      </div>
      <div className="gifty-field">
        <label htmlFor="pe-en">{t('partnerForm.displayNameEn')}</label>
        <input
          id="pe-en"
          className="gifty-input"
          value={displayNameEn}
          disabled={!canManage}
          onChange={(e) => setDisplayNameEn(e.target.value)}
          required
        />
      </div>
      <div className="gifty-field">
        <label htmlFor="pe-commission">{t('partnerForm.commissionBps')}</label>
        <input
          id="pe-commission"
          className="gifty-input"
          dir="ltr"
          type="number"
          min={0}
          max={9999}
          value={commissionBps}
          disabled={!canManage}
          onChange={(e) => setCommissionBps(e.target.value)}
        />
      </div>
      <div className="gifty-field">
        <label htmlFor="pe-daily">{t('partnerForm.dailyCashLimit')}</label>
        <input
          id="pe-daily"
          className="gifty-input"
          dir="ltr"
          value={dailyCashLimitMinor}
          disabled={!canManage}
          onChange={(e) => setDailyCashLimitMinor(e.target.value)}
        />
      </div>
      <div className="gifty-field">
        <label htmlFor="pe-total">{t('partnerForm.totalCashLimit')}</label>
        <input
          id="pe-total"
          className="gifty-input"
          dir="ltr"
          value={totalCashLimitMinor}
          disabled={!canManage}
          onChange={(e) => setTotalCashLimitMinor(e.target.value)}
        />
      </div>
      <div className="gifty-field">
        <label htmlFor="pe-status">{t('partnerForm.status')}</label>
        <select
          id="pe-status"
          className="gifty-input"
          value={status}
          disabled={!canManage}
          onChange={(e) => setStatus(e.target.value as typeof status)}
        >
          <option value="active">{t('tenantStatuses.active')}</option>
          <option value="suspended">{t('tenantStatuses.suspended')}</option>
          <option value="contract_ended">{t('tenantStatuses.contract_ended')}</option>
        </select>
      </div>
      {error ? <p className="gifty-alert gifty-alert--error">{error}</p> : null}
      {message ? <p className="gifty-alert gifty-alert--success">{message}</p> : null}
      {canManage ? (
        <button type="submit" className="gifty-btn" disabled={busy}>
          {busy ? t('partnerForm.saving') : t('partnerForm.save')}
        </button>
      ) : null}
    </form>
  );
}
