import { and, desc, eq, inArray, type SQL } from 'drizzle-orm';
import type {
  CardSummaryDto,
  OrderDto,
  PaymentCodeDto,
  PaymentCodeStatus,
  ProductDto,
} from '@gifty/contracts';
import {
  giftCardProducts,
  giftCards,
  merchants,
  orders,
  partnerPaymentCodes,
  paymentIntents,
  type DbExecutor,
} from '@gifty/db';
import { maskCardCode } from '@gifty/domain';

type ProductRow = typeof giftCardProducts.$inferSelect;
type CodeRow = typeof partnerPaymentCodes.$inferSelect;

export function toProductDto(row: ProductRow): ProductDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    nameAr: row.nameAr,
    nameEn: row.nameEn,
    descriptionAr: row.descriptionAr,
    descriptionEn: row.descriptionEn,
    currencyCode: row.currencyCode,
    fixedAmountsMinor: (row.fixedAmountsJson as string[]) ?? [],
    allowCustomAmount: row.allowCustomAmount,
    minAmountMinor: row.minAmountMinor.toString(),
    maxAmountMinor: row.maxAmountMinor.toString(),
    validityDays: row.validityDays,
  };
}

/** A pending code past its expiry is reported as expired even before the sweeper flips the row. */
export function effectiveCodeStatus(code: Pick<CodeRow, 'status' | 'expiresAt'>, now = new Date()): PaymentCodeStatus {
  return code.status === 'pending' && code.expiresAt.getTime() <= now.getTime() ? 'expired' : code.status;
}

export function toPaymentCodeDto(code: CodeRow): PaymentCodeDto {
  return {
    id: code.id,
    code: code.code,
    status: effectiveCodeStatus(code),
    amountMinor: code.amountMinor.toString(),
    currencyCode: code.currencyCode,
    expiresAt: code.expiresAt.toISOString(),
  };
}

export function toCardSummary(
  card: typeof giftCards.$inferSelect,
  merchant: { displayNameAr: string; displayNameEn: string; category?: string | null; brandColor?: string | null },
): CardSummaryDto {
  const expired =
    card.expiresAt.getTime() <= Date.now() && card.status !== 'blocked' && card.status !== 'voided';
  return {
    id: card.id,
    maskedCode: maskCardCode(card.codeLast4),
    status: expired ? 'expired' : card.status,
    merchantNameAr: merchant.displayNameAr,
    merchantNameEn: merchant.displayNameEn,
    merchantCategory: merchant.category ?? null,
    merchantBrandColor: merchant.brandColor ?? null,
    balanceMinor: card.balanceMinor.toString(),
    faceValueMinor: card.faceValueMinor.toString(),
    currencyCode: card.currencyCode,
    issuedAt: card.issuedAt.toISOString(),
    expiresAt: card.expiresAt.toISOString(),
  };
}

export async function loadOrderDtos(ex: DbExecutor, where: SQL | undefined, limit = 50): Promise<OrderDto[]> {
  const rows = await ex
    .select({
      order: orders,
      merchant: merchants,
      code: partnerPaymentCodes,
      cardId: giftCards.id,
    })
    .from(orders)
    .innerJoin(merchants, eq(merchants.id, orders.merchantId))
    .leftJoin(partnerPaymentCodes, eq(partnerPaymentCodes.orderId, orders.id))
    .leftJoin(giftCards, eq(giftCards.orderId, orders.id))
    .where(where)
    .orderBy(desc(orders.createdAt))
    .limit(limit);

  if (rows.length === 0) {
    return [];
  }

  const intentRows = await ex
    .select()
    .from(paymentIntents)
    .where(inArray(paymentIntents.orderId, [...new Set(rows.map((r) => r.order.id))]))
    .orderBy(desc(paymentIntents.createdAt));
  const latestIntent = new Map<string, (typeof intentRows)[number]>();
  for (const intent of intentRows) {
    if (!latestIntent.has(intent.orderId)) {
      latestIntent.set(intent.orderId, intent);
    }
  }

  return rows.map(({ order, merchant, code, cardId }) => {
    const intent = latestIntent.get(order.id);
    const codeDto = code ? toPaymentCodeDto(code) : null;
    const status =
      order.status === 'pending_payment' && codeDto?.status === 'expired' ? 'expired' : order.status;
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      status,
      paymentMethod: order.paymentMethod,
      amountMinor: order.amountMinor.toString(),
      currencyCode: order.currencyCode,
      merchantId: order.merchantId,
      merchantNameAr: merchant.displayNameAr,
      merchantNameEn: merchant.displayNameEn,
      merchantCategory: merchant.category,
      merchantBrandColor: merchant.brandColor,
      productId: order.productId,
      createdAt: order.createdAt.toISOString(),
      paidAt: order.paidAt ? order.paidAt.toISOString() : null,
      paymentCode: codeDto,
      paymentIntent: intent
        ? {
            provider: intent.provider,
            rail: intent.rail,
            status: intent.status,
            mode: intent.mode as 'stub' | 'live',
          }
        : null,
      cardId: cardId ?? null,
    };
  });
}

export async function loadOwnedOrderDto(ex: DbExecutor, orderId: string, customerId: string): Promise<OrderDto | null> {
  const [dto] = await loadOrderDtos(ex, and(eq(orders.id, orderId), eq(orders.customerId, customerId)), 1);
  return dto ?? null;
}
