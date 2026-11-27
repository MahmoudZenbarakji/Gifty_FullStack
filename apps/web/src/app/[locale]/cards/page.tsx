import type { CardSummaryDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { GiftCardArt } from '@/components/MerchantArt';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

function usedPercent(card: CardSummaryDto): number {
  const face = Number(card.faceValueMinor);
  return face > 0 ? Math.round(((face - Number(card.balanceMinor)) / face) * 100) : 0;
}

export default async function CardsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) {
    redirect({ href: '/login?next=/cards', locale });
  }
  const t = await getTranslations('cards');
  const result = await apiGet<{ items: CardSummaryDto[] }>('/cards');
  const items = result.data?.items ?? [];

  return (
    <AppFrame locale={locale} signedIn title={t('title')} subtitle={t('readOnly')} switchPath="/cards" active="cards">
      <div className="gw-container gw-section">
        {items.length === 0 ? (
          <div className="gw-emptystate">
            <p>{t('empty')}</p>
            <Link className="gw-btn" href="/">
              {t('browse')}
            </Link>
          </div>
        ) : (
          <ul className="gw-wallet">
            {items.map((card, index) => {
              const name = locale === 'ar' ? card.merchantNameAr : card.merchantNameEn;
              const inactive = card.status === 'fully_used' || card.status === 'expired' || card.status === 'blocked' || card.status === 'voided';
              return (
                <li key={card.id} className="gw-enter" style={{ ['--i' as string]: Math.min(index, 8) }}>
                  <Link className="gw-wallet-item" href={`/cards/${card.id}`} aria-label={`${name} ${card.maskedCode}`}>
                    <GiftCardArt
                      merchantName={name}
                      color={card.merchantBrandColor}
                      seed={card.id}
                      amount={money(card.balanceMinor, card.currencyCode, locale)}
                      caption={t('balance')}
                      footnote={card.maskedCode}
                      dim={inactive}
                    />
                    <span className="gw-wallet-meta">
                      <span className={`gw-badge gw-badge--${inactive ? 'bad' : 'ok'}`}>{t(`statuses.${card.status}`)}</span>
                      <span className="gw-muted">
                        {t('expires')}: {dateTime(card.expiresAt, locale)}
                      </span>
                    </span>
                    <span className="gw-meter" aria-hidden="true">
                      <span style={{ inlineSize: `${100 - usedPercent(card)}%` }} />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </AppFrame>
  );
}
