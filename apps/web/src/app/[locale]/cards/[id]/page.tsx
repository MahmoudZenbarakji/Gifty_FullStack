import type { CardDetailDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { AppFrame } from '@/components/AppFrame';
import { GiftCardArt } from '@/components/MerchantArt';
import { RevealCode } from '@/components/RevealCode';
import { ShareGift } from '@/components/ShareGift';
import { redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function CardPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) {
    redirect({ href: `/login?next=/cards/${encodeURIComponent(id)}`, locale });
  }
  const t = await getTranslations('cards');
  const result = await apiGet<CardDetailDto>(`/cards/${encodeURIComponent(id)}`);
  const card = result.data;
  if (!card) {
    notFound();
  }
  const name = locale === 'ar' ? card.merchantNameAr : card.merchantNameEn;
  const inactive = card.status === 'fully_used' || card.status === 'expired' || card.status === 'blocked' || card.status === 'voided';
  const face = Number(card.faceValueMinor);
  const remainingPct = face > 0 ? Math.max(0, Math.min(100, Math.round((Number(card.balanceMinor) / face) * 100))) : 0;
  const used = (BigInt(card.faceValueMinor) - BigInt(card.balanceMinor)).toString();

  return (
    <AppFrame locale={locale} signedIn title={name} subtitle={t('readOnly')} switchPath={`/cards/${id}`} active="cards">
      <div className="gw-container gw-section gw-card-layout">
        <div className="gw-card-hero gw-enter">
          <GiftCardArt
            merchantName={name}
            color={card.merchantBrandColor}
            seed={card.id}
            amount={money(card.balanceMinor, card.currencyCode, locale)}
            caption={t('balance')}
            footnote={card.maskedCode}
            dim={inactive}
          />
          <div className="gw-balance" data-testid="card-balance-block">
            <span className="gw-meter">
              <span style={{ inlineSize: `${remainingPct}%` }} />
            </span>
            <span className="gw-muted">
              {t('usedOf', { used: money(used, card.currencyCode, locale), face: money(card.faceValueMinor, card.currencyCode, locale) })}
            </span>
          </div>
        </div>

        <div className="gw-card-side">
          <section className="gw-panel gw-enter" style={{ ['--i' as string]: 1 }}>
            <h3>{t('balance')}</h3>
            <p className="gw-amount-lg" data-testid="card-balance">
              {money(card.balanceMinor, card.currencyCode, locale)}
            </p>
            <span className={`gw-badge gw-badge--${inactive ? 'bad' : 'ok'}`}>{t(`statuses.${card.status}`)}</span>
            <dl className="gw-kv">
              <div>
                <dt>{t('faceValue')}</dt>
                <dd>{money(card.faceValueMinor, card.currencyCode, locale)}</dd>
              </div>
              <div>
                <dt>{t('expires')}</dt>
                <dd>{dateTime(card.expiresAt, locale)}</dd>
              </div>
              <div>
                <dt>{t('code')}</dt>
                <dd dir="ltr">{card.maskedCode}</dd>
              </div>
            </dl>
          </section>

          {card.status !== 'voided' && card.status !== 'blocked' ? (
            <section className="gw-panel gw-enter" style={{ ['--i' as string]: 2 }}>
              <ShareGift
                cardId={card.id}
                locale={locale}
                initialToken={card.shareToken}
                giftOpenedAt={card.giftOpenedAt}
              />
            </section>
          ) : null}

          <section className="gw-panel gw-enter" style={{ ['--i' as string]: 3 }}>
            <h3>{t('code')}</h3>
            <RevealCode cardId={card.id} />
          </section>

          <section className="gw-panel gw-enter" style={{ ['--i' as string]: 4 }}>
            <h3>{t('history')}</h3>
            <ul className="gw-timeline">
              {card.history.map((item) => (
                <li key={item.id} data-type={item.type}>
                  <span className="gw-timeline-main">
                    <strong>{t(`events.${item.type}`)}</strong>
                    <span className="gw-muted">{dateTime(item.occurredAt, locale)}</span>
                    {item.type === 'deduction' && (item.branchNameAr || item.receiptNumber) ? (
                      <span className="gw-muted">
                        {locale === 'ar' ? item.branchNameAr : item.branchNameEn}
                        {item.receiptNumber ? (
                          <>
                            {' · '}
                            <span dir="ltr">{item.receiptNumber}</span>
                          </>
                        ) : null}
                      </span>
                    ) : null}
                  </span>
                  <span className="gw-timeline-side">
                    <strong>{money(item.amountMinor, card.currencyCode, locale)}</strong>
                    <span className="gw-muted">
                      {t('balance')}: {money(item.balanceAfterMinor, card.currencyCode, locale)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </AppFrame>
  );
}
