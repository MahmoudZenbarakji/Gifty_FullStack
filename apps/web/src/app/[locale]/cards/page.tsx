import type { CardSummaryDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function CardsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) {
    redirect({ href: '/', locale });
  }
  const t = await getTranslations('cards');
  const result = await apiGet<{ items: CardSummaryDto[] }>('/cards');
  const items = result.data?.items ?? [];

  return (
    <AppFrame locale={locale} signedIn title={t('title')} subtitle={t('readOnly')} switchPath="/cards">
      <div className="gifty-wide">
        {items.length === 0 ? (
          <p className="gifty-alert gifty-alert--info">{t('empty')}</p>
        ) : (
          <ul className="gifty-list">
            {items.map((card) => (
              <li key={card.id}>
                <Link className="gifty-list-item" href={`/cards/${card.id}`}>
                  <span>
                    <strong>{locale === 'ar' ? card.merchantNameAr : card.merchantNameEn}</strong>
                    <br />
                    <span className="gifty-muted" dir="ltr">{card.maskedCode}</span>
                    <br />
                    <span className="gifty-muted">{t('expires')}: {dateTime(card.expiresAt, locale)}</span>
                  </span>
                  <span>
                    <span className="gifty-muted">{t('balance')}</span>
                    <br />
                    <strong className="gifty-amount">{money(card.balanceMinor, card.currencyCode, locale)}</strong>
                    <br />
                    <span className="gifty-badge gifty-badge--ok">{t(`statuses.${card.status}`)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppFrame>
  );
}
