'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { ApiCallError, callApi } from '@/lib/client';

export function LoginForm({ locale }: { locale: string }) {
  const t = useTranslations('auth');
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function describe(err: unknown): string {
    const key = err instanceof ApiCallError ? err.code : 'generic';
    return t.has(`errors.${key}`) ? t(`errors.${key}`) : t('errors.generic');
  }

  async function requestCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await callApi<{ devCode?: string }>('/api/bff/auth/otp/request', {
        body: { channel: 'sms', destination: phone },
      });
      setDevCode(result.devCode ?? null);
      setStep('code');
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await callApi('/api/session/verify', {
        body: {
          channel: 'sms',
          destination: phone,
          code,
          locale: locale === 'ar' ? 'ar' : 'en',
          ...(name.trim() ? { displayName: name.trim() } : {}),
        },
      });
      window.location.reload();
    } catch (err) {
      setError(describe(err));
      setBusy(false);
    }
  }

  return (
    <form className="gifty-stack" onSubmit={step === 'phone' ? requestCode : verify} noValidate>
      {step === 'phone' ? (
        <>
          <div className="gifty-field">
            <label htmlFor="phone">{t('phone')}</label>
            <input
              id="phone"
              className="gifty-input"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              dir="ltr"
              placeholder={t('phoneHint')}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
            />
          </div>
          <div className="gifty-field">
            <label htmlFor="name">{t('name')}</label>
            <input id="name" className="gifty-input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <button className="gifty-btn gifty-btn--block" type="submit" disabled={busy || phone.trim().length < 9}>
            {busy ? t('sending') : t('sendCode')}
          </button>
        </>
      ) : (
        <>
          <p className="gifty-alert gifty-alert--info" role="status">{t('codeSent')}</p>
          {devCode ? (
            <p className="gifty-alert gifty-alert--info" data-testid="dev-otp" dir="auto">
              {t('devCode', { code: devCode })}
            </p>
          ) : null}
          <div className="gifty-field">
            <label htmlFor="code">{t('code')}</label>
            <input
              id="code"
              className="gifty-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              dir="ltr"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              required
            />
          </div>
          <button className="gifty-btn gifty-btn--block" type="submit" disabled={busy || code.length !== 6}>
            {busy ? t('verifying') : t('verify')}
          </button>
          <button className="gifty-btn gifty-btn--secondary gifty-btn--block" type="button" onClick={() => setStep('phone')}>
            {t('changeNumber')}
          </button>
        </>
      )}
      {error ? (
        <p className="gifty-alert gifty-alert--error" role="alert">{error}</p>
      ) : null}
    </form>
  );
}
