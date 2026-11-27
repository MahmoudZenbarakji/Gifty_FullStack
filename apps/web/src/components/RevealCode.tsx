'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ApiCallError, callApi } from '@/lib/client';

export function RevealCode({ cardId }: { cardId: string }) {
  const t = useTranslations('cards');
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reveal() {
    setBusy(true);
    setError(null);
    try {
      const result = await callApi<{ code: string }>(`/api/bff/cards/${cardId}/reveal`, { method: 'POST', body: {} });
      setCode(result.code);
    } catch (err) {
      const key = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${key}`) ? t(`errors.${key}`) : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gifty-stack">
      {code ? (
        <>
          <p className="gifty-code" data-testid="card-code">{code}</p>
          <button className="gifty-btn gifty-btn--secondary" type="button" onClick={() => setCode(null)}>{t('hide')}</button>
        </>
      ) : (
        <button className="gifty-btn" type="button" disabled={busy} onClick={reveal}>
          {busy ? t('revealing') : t('reveal')}
        </button>
      )}
      <p className="gifty-muted">{t('revealNote')} {t('revealLogged')}</p>
      {error ? <p className="gifty-alert gifty-alert--error" role="alert">{error}</p> : null}
    </div>
  );
}
