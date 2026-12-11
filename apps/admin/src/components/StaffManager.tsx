'use client';

import type {
  AdminMerchantBranchDto,
  AdminPartnerShopDto,
  AdminStaffCredentialsDto,
  AdminStaffUserDto,
} from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi } from '@/lib/client';
import { CredentialsReveal } from './CredentialsReveal';

type MerchantRole = 'merchant_admin' | 'merchant_branch_manager' | 'merchant_cashier';
type PartnerRole = 'partner_admin' | 'partner_shop_manager' | 'partner_cashier';

export function StaffManager({
  kind,
  tenantId,
  staff,
  branches = [],
  shops = [],
  canManage,
  locale,
}: {
  kind: 'merchant' | 'partner';
  tenantId: string;
  staff: readonly AdminStaffUserDto[];
  branches?: readonly AdminMerchantBranchDto[];
  shops?: readonly AdminPartnerShopDto[];
  canManage: boolean;
  locale: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<MerchantRole | PartnerRole>(
    kind === 'merchant' ? 'merchant_cashier' : 'partner_cashier',
  );
  const [branchId, setBranchId] = useState(branches[0]?.id ?? '');
  const [shopId, setShopId] = useState(shops[0]?.id ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<AdminStaffCredentialsDto | null>(null);
  const [resetUserId, setResetUserId] = useState<string | null>(null);

  const roleOptions = useMemo(
    () =>
      kind === 'merchant'
        ? (['merchant_cashier', 'merchant_branch_manager', 'merchant_admin'] as const)
        : (['partner_cashier', 'partner_shop_manager', 'partner_admin'] as const),
    [kind],
  );

  const needsBranch = kind === 'merchant' && role !== 'merchant_admin';
  const scopeLabel = (user: AdminStaffUserDto) => {
    if (kind === 'merchant') {
      const branch = branches.find((row) => row.id === user.branchId);
      if (!branch) return '—';
      return locale === 'ar' ? branch.nameAr : branch.nameEn;
    }
    const shop = shops.find((row) => row.id === user.shopId);
    if (!shop) return '—';
    return locale === 'ar' ? shop.nameAr : shop.nameEn;
  };

  async function createStaff() {
    if (!canManage) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const path =
        kind === 'merchant'
          ? `/api/bff/admin/merchants/${tenantId}/staff`
          : `/api/bff/admin/partners/${tenantId}/staff`;
      const body =
        kind === 'merchant'
          ? {
              email: email.trim().toLowerCase(),
              displayName: displayName.trim(),
              role,
              branchId: needsBranch || branchId ? branchId || null : null,
              ...(password.trim() ? { password: password.trim() } : {}),
            }
          : {
              email: email.trim().toLowerCase(),
              displayName: displayName.trim(),
              role,
              shopId,
              ...(password.trim() ? { password: password.trim() } : {}),
            };
      const created = await callApi<AdminStaffCredentialsDto>(path, { body });
      setCredentials(created);
      setEmail('');
      setDisplayName('');
      setPassword('');
      setMessage(t('staffForm.created'));
      router.refresh();
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(userId: string, status: 'active' | 'suspended') {
    if (!canManage) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await callApi(`/api/bff/admin/staff/${userId}`, { method: 'PATCH', body: { status } });
      setMessage(status === 'active' ? t('staffForm.enabled') : t('staffForm.disabled'));
      router.refresh();
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  async function resetCredentials(userId: string) {
    if (!canManage) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const reset = await callApi<AdminStaffCredentialsDto>(`/api/bff/admin/staff/${userId}/reset-credentials`, {
        body: { confirm: true },
      });
      setCredentials(reset);
      setResetUserId(null);
      setMessage(t('staffForm.resetDone'));
      router.refresh();
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  if (credentials) {
    return (
      <CredentialsReveal
        credentials={credentials}
        onDismiss={() => {
          setCredentials(null);
          setMessage(null);
        }}
      />
    );
  }

  return (
    <div className="gifty-stack" data-testid={`${kind}-staff-manager`}>
      <div className="gifty-table-wrap">
        {staff.length === 0 ? (
          <p className="gifty-muted">{t('staffForm.empty')}</p>
        ) : (
          <table className="gifty-table">
            <thead>
              <tr>
                <th>{t('staffForm.columns.name')}</th>
                <th>{t('staffForm.columns.email')}</th>
                <th>{t('staffForm.columns.role')}</th>
                <th>{t('staffForm.columns.scope')}</th>
                <th>{t('staffForm.columns.status')}</th>
                {canManage ? <th>{t('staffForm.columns.actions')}</th> : null}
              </tr>
            </thead>
            <tbody>
              {staff.map((user) => (
                <tr key={user.id}>
                  <td>{user.displayName ?? '—'}</td>
                  <td>
                    <code dir="ltr">{user.email}</code>
                  </td>
                  <td>{t.has(`staffRoles.${user.role}`) ? t(`staffRoles.${user.role}`) : user.role}</td>
                  <td>{scopeLabel(user)}</td>
                  <td>{t(`staffStatuses.${user.status}`)}</td>
                  {canManage ? (
                    <td>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        {user.status === 'active' ? (
                          <button
                            type="button"
                            className="gifty-btn gifty-btn--secondary"
                            disabled={busy}
                            onClick={() => void setStatus(user.id, 'suspended')}
                          >
                            {t('staffForm.disable')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="gifty-btn gifty-btn--secondary"
                            disabled={busy}
                            onClick={() => void setStatus(user.id, 'active')}
                          >
                            {t('staffForm.enable')}
                          </button>
                        )}
                        {resetUserId === user.id ? (
                          <>
                            <button
                              type="button"
                              className="gifty-btn"
                              disabled={busy}
                              onClick={() => void resetCredentials(user.id)}
                            >
                              {t('staffForm.resetConfirm')}
                            </button>
                            <button
                              type="button"
                              className="gifty-btn gifty-btn--secondary"
                              disabled={busy}
                              onClick={() => setResetUserId(null)}
                            >
                              {t('staffForm.cancel')}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="gifty-btn gifty-btn--secondary"
                            disabled={busy}
                            onClick={() => setResetUserId(user.id)}
                          >
                            {t('staffForm.reset')}
                          </button>
                        )}
                      </div>
                      {resetUserId === user.id ? <p className="gifty-alert gifty-alert--info">{t('staffForm.resetWarning')}</p> : null}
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
          data-testid={`${kind}-staff-create`}
          onSubmit={(event) => {
            event.preventDefault();
            void createStaff();
          }}
        >
          <h3 style={{ margin: 0 }}>{t('staffForm.createTitle')}</h3>
          <p className="gifty-muted">{t('staffForm.createHint')}</p>
          <div className="gifty-field">
            <label htmlFor={`${kind}-staff-email`}>{t('staffForm.email')}</label>
            <input
              id={`${kind}-staff-email`}
              className="gifty-input"
              dir="ltr"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="gifty-field">
            <label htmlFor={`${kind}-staff-name`}>{t('staffForm.displayName')}</label>
            <input
              id={`${kind}-staff-name`}
              className="gifty-input"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>
          <div className="gifty-field">
            <label htmlFor={`${kind}-staff-role`}>{t('staffForm.role')}</label>
            <select
              id={`${kind}-staff-role`}
              className="gifty-input"
              value={role}
              onChange={(e) => setRole(e.target.value as MerchantRole | PartnerRole)}
            >
              {roleOptions.map((option) => (
                <option key={option} value={option}>
                  {t(`staffRoles.${option}`)}
                </option>
              ))}
            </select>
          </div>
          {kind === 'merchant' ? (
            <div className="gifty-field">
              <label htmlFor="merchant-staff-branch">{t('staffForm.branch')}</label>
              <select
                id="merchant-staff-branch"
                className="gifty-input"
                value={branchId}
                required={needsBranch}
                onChange={(e) => setBranchId(e.target.value)}
              >
                {!needsBranch ? <option value="">{t('staffForm.branchOptional')}</option> : null}
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {locale === 'ar' ? branch.nameAr : branch.nameEn} ({branch.code})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="gifty-field">
              <label htmlFor="partner-staff-shop">{t('staffForm.shop')}</label>
              <select
                id="partner-staff-shop"
                className="gifty-input"
                value={shopId}
                required
                onChange={(e) => setShopId(e.target.value)}
              >
                {shops.map((shop) => (
                  <option key={shop.id} value={shop.id}>
                    {locale === 'ar' ? shop.nameAr : shop.nameEn} ({shop.code})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="gifty-field">
            <label htmlFor={`${kind}-staff-password`}>{t('staffForm.passwordOptional')}</label>
            <input
              id={`${kind}-staff-password`}
              className="gifty-input"
              dir="ltr"
              type="text"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('staffForm.passwordPlaceholder')}
            />
          </div>
          {error ? <p className="gifty-alert gifty-alert--error">{error}</p> : null}
          {message ? <p className="gifty-alert gifty-alert--success">{message}</p> : null}
          <button type="submit" className="gifty-btn" disabled={busy || (kind === 'partner' && shops.length === 0)}>
            {busy ? t('staffForm.creating') : t('staffForm.create')}
          </button>
          {kind === 'partner' && shops.length === 0 ? <p className="gifty-muted">{t('staffForm.needShop')}</p> : null}
          {kind === 'merchant' && needsBranch && branches.length === 0 ? (
            <p className="gifty-muted">{t('staffForm.needBranch')}</p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
