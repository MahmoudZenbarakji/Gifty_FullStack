'use client';

import type { GiftShareLinkDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ApiCallError, callApi } from '@/lib/client';

function absoluteGiftUrl(path: string, locale: string): string {
  if (typeof window === 'undefined') return path;
  return `${window.location.origin}/${locale}${path}`;
}

export function ShareGift({
  cardId,
  locale,
  initialToken,
  giftOpenedAt,
}: {
  cardId: string;
  locale: string;
  initialToken?: string | null;
  giftOpenedAt?: string | null;
}) {
  const t = useTranslations('gift');
  const [token, setToken] = useState(initialToken ?? null);
  const [openedAt, setOpenedAt] = useState(giftOpenedAt ?? null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ensureLink(): Promise<string | null> {
    if (token) return token;
    setBusy(true);
    setError(null);
    try {
      const result = await callApi<GiftShareLinkDto>(`/api/bff/cards/${cardId}/share`, {
        method: 'POST',
        body: {},
      });
      setToken(result.shareToken);
      setOpenedAt(result.giftOpenedAt);
      return result.shareToken;
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    const shareToken = await ensureLink();
    if (!shareToken) return;
    const url = absoluteGiftUrl(`/gifts/${shareToken}`, locale);
    try {
      await navigator.clipboard?.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(t('errors.generic'));
    }
  }

  async function shareWhatsApp() {
    const shareToken = await ensureLink();
    if (!shareToken) return;
    const url = absoluteGiftUrl(`/gifts/${shareToken}`, locale);
    const text = `${t('whatsappText')}\n${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  }

  return (
    <div className="gw-share" data-testid="gift-share">
      <h3>{t('shareTitle')}</h3>
      <p>{t('shareBody')}</p>
      <div className="gw-share-actions">
        <button className="gw-btn" type="button" disabled={busy} onClick={() => void copyLink()} data-testid="gift-copy">
          {copied ? t('copied') : t('copyLink')}
        </button>
        <button
          className="gw-btn gw-btn--ghost"
          type="button"
          disabled={busy}
          onClick={() => void shareWhatsApp()}
          data-testid="gift-whatsapp"
        >
          {t('whatsapp')}
        </button>
      </div>
      {openedAt ? (
        <p className="gw-hint" data-testid="gift-opened">
          {t('openedHint')}
        </p>
      ) : token ? (
        <p className="gw-hint">{t('waitingOpen')}</p>
      ) : null}
      {error ? (
        <p className="gw-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
