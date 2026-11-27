'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { ArrowIcon } from './Icons';
import { ApiCallError, callApi } from '@/lib/client';

export interface DemoPhone {
  readonly phone: string;
  readonly label: string;
}

export function LoginForm({
  locale,
  nextPath = '/',
  demoPhones = [],
}: {
  locale: string;
  nextPath?: string;
  demoPhones?: readonly DemoPhone[];
}) {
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
      setCode('');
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
      window.location.assign(`/${locale}${nextPath === '/' ? '' : nextPath}`);
    } catch (err) {
      setError(describe(err));
      setBusy(false);
    }
  }

  return (
    <form className="gw-form" onSubmit={step === 'phone' ? requestCode : verify} noValidate>
      {step === 'phone' ? (
        <>
          {demoPhones.length > 0 ? (
            <div className="gw-demo" data-testid="demo-banner">
              <strong>{t('devBannerTitle')}</strong>
              <span>{t('devBannerBody')}</span>
              <div className="gw-demo-phones">
                {demoPhones.map((demo) => (
                  <button
                    key={demo.phone}
                    type="button"
                    className="gw-demo-phone"
                    aria-pressed={phone === demo.phone}
                    onClick={() => setPhone(demo.phone)}
                  >
                    <span dir="ltr">{demo.phone}</span>
                    <small>{demo.label}</small>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="gw-field">
            <label htmlFor="phone">{t('phone')}</label>
            <input
              id="phone"
              className="gw-input"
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
          <div className="gw-field">
            <label htmlFor="name">{t('name')}</label>
            <input id="name" className="gw-input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <button className="gw-btn gw-btn--block" type="submit" disabled={busy || phone.trim().length < 9}>
            {busy ? t('sending') : t('sendCode')}
            <ArrowIcon />
          </button>
        </>
      ) : (
        <>
          <p className="gw-note" role="status">
            {t('codeSent', { phone })}
          </p>
          {devCode ? (
            <div className="gw-devcode" data-testid="dev-otp">
              <span>{t('devCodeTitle')}</span>
              <strong dir="ltr">{devCode}</strong>
              <button type="button" className="gw-link-btn" onClick={() => setCode(devCode)}>
                {t('useCode')}
              </button>
            </div>
          ) : null}
          <div className="gw-field">
            <label htmlFor="code">{t('code')}</label>
            <input
              id="code"
              className="gw-input gw-input--code"
              inputMode="numeric"
              autoComplete="one-time-code"
              dir="ltr"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              required
            />
          </div>
          <button className="gw-btn gw-btn--block" type="submit" disabled={busy || code.length !== 6}>
            {busy ? t('verifying') : t('verify')}
            <ArrowIcon />
          </button>
          <button className="gw-btn gw-btn--ghost gw-btn--block" type="button" onClick={() => setStep('phone')}>
            {t('changeNumber')}
          </button>
        </>
      )}
      {error ? (
        <p className="gw-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
