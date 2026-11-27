'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { ApiCallError, callApi } from '@/lib/client';

export function LoginForm() {
  const t = useTranslations('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await callApi('/api/session/login', { body: { email, password, totpCode } });
      window.location.reload();
    } catch (err) {
      const key = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${key}`) ? t(`errors.${key}`) : t('errors.generic'));
      setTotpCode('');
      setBusy(false);
    }
  }

  return (
    <form className="gifty-stack" onSubmit={submit} noValidate>
      <div className="gifty-field">
        <label htmlFor="email">{t('email')}</label>
        <input id="email" className="gifty-input" type="email" dir="ltr" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="password">{t('password')}</label>
        <input id="password" className="gifty-input" type="password" dir="ltr" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </div>
      <div className="gifty-field">
        <label htmlFor="totp">{t('totp')}</label>
        <input
          id="totp"
          className="gifty-input"
          inputMode="numeric"
          dir="ltr"
          autoComplete="one-time-code"
          maxLength={6}
          value={totpCode}
          onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
          required
        />
      </div>
      <button className="gifty-btn gifty-btn--block" type="submit" disabled={busy || !email || !password || totpCode.length !== 6}>
        {busy ? t('submitting') : t('submit')}
      </button>
      {error ? <p className="gifty-alert gifty-alert--error" role="alert">{error}</p> : null}
    </form>
  );
}
