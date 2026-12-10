import type { AdminCardSummaryDto, ListDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { CardSearch } from '@/components/CardSearch';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f-]{36}$/i;

export default async function CardsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ ownerId?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
  }
  const { ownerId } = await searchParams;
  const owner = ownerId && UUID.test(ownerId) ? ownerId : undefined;
  const t = await getTranslations();
  const result = await apiGet<ListDto<AdminCardSummaryDto>>(owner ? `/admin/cards?ownerId=${owner}` : '/admin/cards');
  const pick = (ar: string, en: string) => (locale === 'ar' ? ar : en);

  return (
    <AppFrame locale={locale} session={session} title={t('cards.title')} subtitle={t('cards.subtitle')} switchPath="/cards" active="cards">
      <SurfaceCard title={t('cards.searchLabel')}>
        <CardSearch />
      </SurfaceCard>
      <div className="gifty-wide">
        <SurfaceCard title={owner ? t('cards.forCustomer') : t('cards.recent')}>
          {result.data && result.data.items.length > 0 ? (
            <div className="gifty-table-wrap">
              <table className="gifty-table" data-testid="cards-table">
                <thead>
                  <tr>
                    <th>{t('cards.columns.code')}</th>
                    <th>{t('cards.columns.merchant')}</th>
                    <th>{t('cards.columns.owner')}</th>
                    <th>{t('cards.columns.balance')}</th>
                    <th>{t('cards.columns.status')}</th>
                    <th>{t('cards.columns.issued')}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.data.items.map((card) => (
                    <tr key={card.id}>
                      <td dir="ltr">
                        <Link href={`/cards/${card.id}`}>{card.maskedCode}</Link>
                      </td>
                      <td>{pick(card.merchantNameAr, card.merchantNameEn)}</td>
                      <td>{card.ownerMaskedName}</td>
                      <td>
                        {money(card.balanceMinor, card.currencyCode, locale)}
                        <span className="gifty-muted"> / {money(card.faceValueMinor, card.currencyCode, locale)}</span>
                      </td>
                      <td>{t(`cardStatuses.${card.status}`)}</td>
                      <td>{dateTime(card.issuedAt, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="gifty-muted">{t('cards.empty')}</p>
          )}
        </SurfaceCard>
      </div>
    </AppFrame>
  );
}
