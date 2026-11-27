'use client';

import type { AdminCardSummaryDto, ListDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { useRouter } from '@/i18n/navigation';
import { ApiCallError, callApi } from '@/lib/client';

export function CardSearch() {
  const t = useTranslations();
  const router = useRouter();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const result = await callApi<ListDto<AdminCardSummaryDto>>('/api/bff/admin/cards/search', { body: { code } });
      const found = result.items[0];
      if (found) {
        setCode('');
        router.push(`/cards/${found.id}`);
        return;
      }
      setMessage(t('cards.notFound'));
    } catch (err) {
      const errorCode = err instanceof ApiCallError ? err.code : 'generic';
      setMessage(t.has(`errors.${errorCode}`) ? t(`errors.${errorCode}`) : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="gifty-stack" onSubmit={submit} noValidate>
      <div className="gifty-field">
        <label htmlFor="card-code">{t('cards.searchLabel')}</label>
        <input
          id="card-code"
          className="gifty-input gifty-input--code"
          dir="ltr"
          autoComplete="off"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </div>
      <button className="gifty-btn" type="submit" disabled={busy || code.trim().length < 4} data-testid="card-search">
        {busy ? t('cards.searching') : t('cards.search')}
      </button>
      {message ? (
        <p className="gifty-alert gifty-alert--info" role="status">
          {message}
        </p>
      ) : null}
    </form>
  );
}
