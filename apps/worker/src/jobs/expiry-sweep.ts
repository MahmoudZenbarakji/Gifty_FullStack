import { and, eq, inArray, lte } from 'drizzle-orm';
import { enqueueOutboxEvent, orders, partnerPaymentCodes, type GiftyDatabase } from '@gifty/db';

/**
 * Expires pending partner payment codes past their deadline together with their unpaid orders.
 * Each code is locked, so a concurrent Redeem either wins (and the code is skipped here) or
 * observes the expired state, never both.
 */
export async function sweepExpiredPaymentCodes(db: GiftyDatabase, limit = 200): Promise<number> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(partnerPaymentCodes)
      .where(and(eq(partnerPaymentCodes.status, 'pending'), lte(partnerPaymentCodes.expiresAt, new Date())))
      .limit(limit)
      .for('update', { skipLocked: true });
    if (due.length === 0) {
      return 0;
    }

    await tx
      .update(partnerPaymentCodes)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(inArray(partnerPaymentCodes.id, due.map((c) => c.id)));

    const expiredOrders = await tx
      .update(orders)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(and(inArray(orders.id, due.map((c) => c.orderId)), eq(orders.status, 'pending_payment')))
      .returning({ id: orders.id, customerId: orders.customerId });

    for (const order of expiredOrders) {
      await enqueueOutboxEvent(tx, {
        aggregateType: 'order',
        aggregateId: order.id,
        eventType: 'ORDER_EXPIRED',
        correlationId: `expiry-sweep-${order.id}`,
        payload: { orderId: order.id, customerId: order.customerId, cardId: null },
      });
    }
    return due.length;
  });
}
