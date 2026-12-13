'use client';

import type { GiftUnboxDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { GiftCardArt } from './MerchantArt';
import { brandVars } from '@/lib/brand';
import { callApi } from '@/lib/client';
import { money } from '@/lib/format';

type Phase = 'idle' | 'opening' | 'revealed';

export function GiftUnbox({ initial, locale }: { initial: GiftUnboxDto; locale: string }) {
  const t = useTranslations('gift');
  const [gift, setGift] = useState(initial);
  const [phase, setPhase] = useState<Phase>(initial.giftOpenedAt ? 'revealed' : 'idle');
  const merchantName = locale === 'ar' ? gift.merchantNameAr : gift.merchantNameEn;

  useEffect(() => {
    if (phase !== 'opening') return;
    const timer = window.setTimeout(() => setPhase('revealed'), 900);
    return () => window.clearTimeout(timer);
  }, [phase]);

  async function openGift() {
    if (phase !== 'idle') return;
    setPhase('opening');
    try {
      const updated = await callApi<GiftUnboxDto>(`/api/bff/gifts/${encodeURIComponent(gift.shareToken)}/open`, {
        method: 'POST',
        body: {},
      });
      setGift(updated);
    } catch {
      /* Animation still completes; sender may refresh later for opened state. */
    }
  }

  return (
    <div className="gw-unbox" style={brandVars(gift.merchantBrandColor, gift.shareToken)} data-testid="gift-unbox" data-phase={phase}>
      <div className="gw-unbox-atmosphere" aria-hidden="true" />
      <header className="gw-unbox-brand">
        <span className="gw-wordmark-dot" aria-hidden="true" />
        <span>{t('brand')}</span>
      </header>

      {phase !== 'revealed' ? (
        <button
          type="button"
          className={`gw-giftbox ${phase === 'opening' ? 'gw-giftbox--open' : 'gw-giftbox--idle'}`}
          onClick={() => void openGift()}
          disabled={phase !== 'idle'}
          aria-label={t('tapToOpen')}
          data-testid="gift-box"
        >
          <span className="gw-giftbox-lid" aria-hidden="true" />
          <span className="gw-giftbox-body" aria-hidden="true">
            <span className="gw-giftbox-bow" />
          </span>
          {phase === 'idle' ? <span className="gw-giftbox-hint">{t('tapToOpen')}</span> : null}
        </button>
      ) : (
        <div className="gw-unbox-reveal gw-enter" data-testid="gift-reveal">
          <p className="gw-unbox-eyebrow">{t('forYou')}</p>
          <h1 className="gw-unbox-title">{t('revealedTitle')}</h1>
          <p className="gw-unbox-sub">{t('revealedBody', { merchant: merchantName })}</p>
          <GiftCardArt
            merchantName={merchantName}
            color={gift.merchantBrandColor}
            seed={gift.shareToken}
            amount={money(gift.balanceMinor, gift.currencyCode, locale)}
            caption={t('balance')}
            footnote={gift.maskedCode}
            tilt
          />
        </div>
      )}
    </div>
  );
}
