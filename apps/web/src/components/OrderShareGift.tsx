'use client';

import { ShareGift } from './ShareGift';

/** Paid-order share panel — only mounts when a card was issued. */
export function OrderShareGift({ cardId, locale }: { cardId: string; locale: string }) {
  return (
    <section className="gw-panel gw-enter" style={{ ['--i' as string]: 1 }} data-testid="order-gift-share">
      <ShareGift cardId={cardId} locale={locale} />
    </section>
  );
}
