'use client';

import QRCode from 'qrcode';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { AdminStaffCredentialsDto } from '@gifty/contracts';

export function CredentialsReveal({
  credentials,
  onDismiss,
}: {
  credentials: AdminStaffCredentialsDto;
  onDismiss: () => void;
}) {
  const t = useTranslations('staffForm');
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(credentials.otpauthUri, { margin: 1, width: 220, errorCorrectionLevel: 'M' }).then((url) => {
      if (!cancelled) setQr(url);
    });
    return () => {
      cancelled = true;
    };
  }, [credentials.otpauthUri]);

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
    } catch {
      setCopied(null);
    }
  }

  return (
    <div className="gifty-stack" data-testid="credentials-reveal" role="region" aria-label={t('credentialsTitle')}>
      <h3 style={{ margin: 0 }}>{t('credentialsTitle')}</h3>
      <p className="gifty-alert gifty-alert--info">{t('credentialsOnce')}</p>
      <div className="gifty-field">
        <label>{t('email')}</label>
        <code dir="ltr">{credentials.email}</code>
      </div>
      <div className="gifty-field">
        <label htmlFor="cred-password">{t('password')}</label>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <input id="cred-password" className="gifty-input" dir="ltr" readOnly value={credentials.password} />
          <button type="button" className="gifty-btn gifty-btn--secondary" onClick={() => void copy('password', credentials.password)}>
            {copied === 'password' ? t('copied') : t('copy')}
          </button>
        </div>
      </div>
      <div className="gifty-field">
        <label htmlFor="cred-secret">{t('totpSecret')}</label>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <input id="cred-secret" className="gifty-input" dir="ltr" readOnly value={credentials.totpSecret} />
          <button type="button" className="gifty-btn gifty-btn--secondary" onClick={() => void copy('secret', credentials.totpSecret)}>
            {copied === 'secret' ? t('copied') : t('copy')}
          </button>
        </div>
      </div>
      <div className="gifty-field">
        <label>{t('otpauth')}</label>
        <p className="gifty-muted" dir="ltr" style={{ wordBreak: 'break-all', fontSize: '0.85rem' }}>
          {credentials.otpauthUri}
        </p>
      </div>
      {qr ? (
        <p style={{ margin: 0 }}>
          <img src={qr} alt={t('qrAlt')} width={220} height={220} />
        </p>
      ) : null}
      <button type="button" className="gifty-btn" data-testid="credentials-dismiss" onClick={onDismiss}>
        {t('credentialsDismiss')}
      </button>
    </div>
  );
}
