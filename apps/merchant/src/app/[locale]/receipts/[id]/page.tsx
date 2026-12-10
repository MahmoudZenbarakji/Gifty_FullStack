import type { DeductionReceiptDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { ReceiptView } from '@/components/ReceiptView';
import { redirect } from '@/i18n/navigation';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

const UUID_PATTERN = /^[0-9a-f-]{36}$/i;

export default async function ReceiptPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) {
    redirect({ href: '/', locale });
  }
  const t = await getTranslations('receipt');
  const result = UUID_PATTERN.test(id) ? await apiGet<DeductionReceiptDto>(`/merchant/deductions/${id}`) : null;

  return (
    <AppFrame locale={locale} signedIn title={t('title')} subtitle={t('subtitle')} switchPath={`/receipts/${id}`} active="transactions">
      <div className="gifty-wide">
        {result?.data ? (
          <SurfaceCard title={t('title')}>
            <ReceiptView receipt={result.data} locale={locale} />
          </SurfaceCard>
        ) : (
          <p className="gifty-alert gifty-alert--error" role="alert">{t('notFound')}</p>
        )}
      </div>
    </AppFrame>
  );
}
