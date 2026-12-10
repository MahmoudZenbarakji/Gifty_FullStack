'use client';

import type { CatalogCategoryDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi } from '@/lib/client';

type TenantStatus = CatalogCategoryDto['status'];

export function CategoryManager({ items }: { items: readonly CatalogCategoryDto[] }) {
  const t = useTranslations();
  const router = useRouter();
  const [slug, setSlug] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [sortOrder, setSortOrder] = useState('0');
  const [status, setStatus] = useState<TenantStatus>('active');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = (err: unknown) => {
    const code = err instanceof ApiCallError ? err.code : 'generic';
    setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
  };

  const resetCreate = () => {
    setSlug('');
    setNameAr('');
    setNameEn('');
    setSortOrder('0');
    setStatus('active');
  };

  const startEdit = (row: CatalogCategoryDto) => {
    setEditingId(row.id);
    setSlug(row.slug);
    setNameAr(row.nameAr);
    setNameEn(row.nameEn);
    setSortOrder(String(row.sortOrder));
    setStatus(row.status);
    setMessage(null);
    setError(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    resetCreate();
    setError(null);
  };

  async function submit() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (editingId) {
        await callApi<CatalogCategoryDto>(`/api/bff/admin/categories/${editingId}`, {
          method: 'PATCH',
          body: {
            nameAr: nameAr.trim(),
            nameEn: nameEn.trim(),
            sortOrder: Number.parseInt(sortOrder, 10) || 0,
            status,
          },
        });
        setMessage(t('categoriesPage.updated'));
        cancelEdit();
      } else {
        await callApi<CatalogCategoryDto>('/api/bff/admin/categories', {
          body: {
            slug: slug.trim().toLowerCase(),
            nameAr: nameAr.trim(),
            nameEn: nameEn.trim(),
            sortOrder: Number.parseInt(sortOrder, 10) || 0,
            status,
          },
        });
        setMessage(t('categoriesPage.created'));
        resetCreate();
      }
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gifty-stack gifty-wide">
      <div className="gifty-table-wrap" data-testid="categories-table">
        {items.length === 0 ? (
          <p className="gifty-muted">{t('categoriesPage.empty')}</p>
        ) : (
          <table className="gifty-table">
            <thead>
              <tr>
                <th>{t('categoriesPage.columns.slug')}</th>
                <th>{t('categoriesPage.columns.nameAr')}</th>
                <th>{t('categoriesPage.columns.nameEn')}</th>
                <th>{t('categoriesPage.columns.sort')}</th>
                <th>{t('categoriesPage.columns.status')}</th>
                <th>{t('categoriesPage.columns.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id}>
                  <td>
                    <code>{row.slug}</code>
                  </td>
                  <td>{row.nameAr}</td>
                  <td>{row.nameEn}</td>
                  <td>{row.sortOrder}</td>
                  <td>{t(`tenantStatuses.${row.status}`)}</td>
                  <td>
                    <button type="button" className="gifty-btn gifty-btn--secondary" onClick={() => startEdit(row)}>
                      {t('categoriesPage.edit')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <form
        className="gifty-stack"
        data-testid="category-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h3 style={{ margin: 0 }}>{editingId ? t('categoriesPage.editTitle') : t('categoriesPage.createTitle')}</h3>
        {!editingId ? (
          <div className="gifty-field">
            <label htmlFor="cat-slug">{t('categoriesPage.slug')}</label>
            <input
              id="cat-slug"
              className="gifty-input"
              dir="ltr"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              required
              pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
            />
          </div>
        ) : (
          <p className="gifty-muted">
            <code>{slug}</code>
          </p>
        )}
        <div className="gifty-field">
          <label htmlFor="cat-ar">{t('categoriesPage.nameAr')}</label>
          <input id="cat-ar" className="gifty-input" value={nameAr} onChange={(e) => setNameAr(e.target.value)} required />
        </div>
        <div className="gifty-field">
          <label htmlFor="cat-en">{t('categoriesPage.nameEn')}</label>
          <input id="cat-en" className="gifty-input" value={nameEn} onChange={(e) => setNameEn(e.target.value)} required />
        </div>
        <div className="gifty-field">
          <label htmlFor="cat-sort">{t('categoriesPage.sortOrder')}</label>
          <input
            id="cat-sort"
            className="gifty-input"
            dir="ltr"
            type="number"
            min={0}
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
          />
        </div>
        <div className="gifty-field">
          <label htmlFor="cat-status">{t('categoriesPage.status')}</label>
          <select
            id="cat-status"
            className="gifty-input"
            value={status}
            onChange={(e) => setStatus(e.target.value as TenantStatus)}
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
          <button type="submit" className="gifty-btn" disabled={busy} data-testid="category-submit">
            {busy
              ? editingId
                ? t('categoriesPage.saving')
                : t('categoriesPage.creating')
              : editingId
                ? t('categoriesPage.save')
                : t('categoriesPage.create')}
          </button>
          {editingId ? (
            <button type="button" className="gifty-btn gifty-btn--secondary" onClick={cancelEdit} disabled={busy}>
              {t('categoriesPage.cancelEdit')}
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}
