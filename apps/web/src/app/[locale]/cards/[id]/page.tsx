import type { CardDetailDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { AppFrame } from '@/components/AppFrame';
import { RevealCode } from '@/components/RevealCode';
import { redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function CardPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) {
    redirect({ href: '/', locale });
  }
  const t = await getTranslations('cards');
  const result = await apiGet<CardDetailDto>(`/cards/${encodeURIComponent(id)}`);
  const card = result.data;
  if (!card) {
    notFound();
  }

  return (
    <AppFrame locale={locale} signedIn title={locale === 'ar' ? card.merchantNameAr : card.merchantNameEn} subtitle={t('readOnly')} switchPath={`/cards/${id}`}>
      <SurfaceCard title={t('balance')} badge={{ label: t(`statuses.${card.status}`), tone: 'ok' }}>
        <div className="gifty-stack">
          <p className="gifty-amount" data-testid="card-balance">{money(card.balanceMinor, card.currencyCode, locale)}</p>
          <dl className="gifty-kv">
            <div className="gifty-kv-row"><dt>{t('faceValue')}</dt><dd>{money(card.faceValueMinor, card.currencyCode, locale)}</dd></div>
            <div className="gifty-kv-row"><dt>{t('expires')}</dt><dd>{dateTime(card.expiresAt, locale)}</dd></div>
            <div className="gifty-kv-row"><dt>{t('code')}</dt><dd dir="ltr">{card.maskedCode}</dd></div>
          </dl>
        </div>
      </SurfaceCard>
      <SurfaceCard title={t('code')}>
        <RevealCode cardId={card.id} />
      </SurfaceCard>
      <SurfaceCard title={t('history')}>
        <ul className="gifty-list">
          {card.history.map((item) => (
            <li key={item.id} className="gifty-list-item">
              <span>
                <strong>{t(`events.${item.type}`)}</strong>
                <br />
                <span className="gifty-muted">{dateTime(item.occurredAt, locale)}</span>
                {item.type === 'deduction' && (item.branchNameAr || item.receiptNumber) ? (
                  <>
                    <br />
                    <span className="gifty-muted">
                      {locale === 'ar' ? item.branchNameAr : item.branchNameEn}
                      {item.receiptNumber ? <> · <span dir="ltr">{item.receiptNumber}</span></> : null}
                    </span>
                  </>
                ) : null}
              </span>
              <span>
                <strong>{money(item.amountMinor, card.currencyCode, locale)}</strong>
                <br />
                <span className="gifty-muted">{t('balance')}: {money(item.balanceAfterMinor, card.currencyCode, locale)}</span>
              </span>
            </li>
          ))}
        </ul>
      </SurfaceCard>
    </AppFrame>
  );
}
