import type { OrderDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { AppFrame } from '@/components/AppFrame';
import { OrderView } from '@/components/OrderView';
import { redirect } from '@/i18n/navigation';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function OrderPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  if (!(await getSession())) {
    redirect({ href: `/login?next=/orders/${encodeURIComponent(id)}`, locale });
  }
  const t = await getTranslations('orders');
  const result = await apiGet<OrderDto>(`/orders/${encodeURIComponent(id)}`);
  if (!result.data) {
    notFound();
  }

  return (
    <AppFrame locale={locale} signedIn title={t('title')} switchPath={`/orders/${id}`} active="orders">
      <div className="gw-container gw-section gw-narrow">
        <OrderView initial={result.data} locale={locale} />
      </div>
    </AppFrame>
  );
}
