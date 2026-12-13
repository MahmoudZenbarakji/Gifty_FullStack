import type { GiftUnboxDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { GiftUnbox } from '@/components/GiftUnbox';
import { apiGet } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function GiftPage({ params }: { params: Promise<{ locale: string; token: string }> }) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('gift');
  const result = await apiGet<GiftUnboxDto>(`/gifts/${encodeURIComponent(token)}`);
  if (!result.ok || !result.data) {
    notFound();
  }

  return (
    <main className="gw-unbox-page" aria-label={t('pageLabel')}>
      <GiftUnbox initial={result.data} locale={locale} />
    </main>
  );
}
