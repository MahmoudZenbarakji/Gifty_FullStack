import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { ActorContext, AuthRealm } from '@gifty/config';
import {
  enqueueOutboxEvent,
  ensureLedgerAccount,
  giftCardProducts,
  giftCards,
  orders,
  postLedgerTransaction,
  type DbExecutor,
} from '@gifty/db';
import {
  assertOrderTransition,
  cardCodeLastFour,
  encryptCardCode,
  generateCardCode,
  hashCardCode,
} from '@gifty/domain';
import { AuditService } from '../common/audit.service';
import type { RequestMeta } from '../common/request-context';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';

export type PaidVia = 'partner_cash' | 'online';

export interface ConfirmPaymentInput {
  readonly orderId: string;
  readonly via: PaidVia;
  readonly paymentMethod: 'partner_cash' | 'bank_card' | 'syriatel_cash' | 'mtn_cash' | 'shamcash';
  readonly partnerId?: string;
  readonly actor: Pick<ActorContext, 'actorId' | 'role'> & {
    realm: AuthRealm;
    partnerId?: string;
    shopId?: string;
  };
  readonly meta: RequestMeta;
}

export type ConfirmPaymentResult =
  | { readonly ok: true; readonly cardId: string; readonly customerId: string; readonly paidAt: Date }
  | { readonly ok: false; readonly reason: 'order_not_payable' };

export const LEDGER_TX_CARD_ISSUE = 'card_issue';

/**
 * The single place where "payment confirmed" turns into a paid order, a gift card and ledger
 * postings. Partner Redeem and the online webhook both call it inside their own transaction, so
 * issuance is atomic with whatever confirmed the payment and cannot diverge between rails.
 */
@Injectable()
export class CardIssuanceService {
  constructor(
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  async confirmPaymentAndIssueCard(tx: DbExecutor, input: ConfirmPaymentInput): Promise<ConfirmPaymentResult> {
    const paidAt = new Date();

    const [order] = await tx
      .update(orders)
      .set({ status: 'paid', paidAt, paymentMethod: input.paymentMethod, updatedAt: paidAt })
      .where(and(eq(orders.id, input.orderId), eq(orders.status, 'pending_payment')))
      .returning();
    if (!order) {
      return { ok: false, reason: 'order_not_payable' };
    }
    assertOrderTransition('pending_payment', 'paid');

    const [product] = await tx
      .select({ validityDays: giftCardProducts.validityDays })
      .from(giftCardProducts)
      .where(eq(giftCardProducts.id, order.productId))
      .limit(1);
    if (!product) {
      throw new Error(`Product ${order.productId} missing for order ${order.id}`);
    }

    const code = generateCardCode();
    const { encrypted, keyVersion } = encryptCardCode(this.config.secrets.cardCodeKeyring, code);
    const expiresAt = new Date(paidAt.getTime() + product.validityDays * 86_400_000);

    const [card] = await tx
      .insert(giftCards)
      .values({
        orderId: order.id,
        ownerCustomerId: order.customerId,
        merchantId: order.merchantId,
        productId: order.productId,
        codeHash: hashCardCode(this.config.secrets.cardCodePepper, code),
        codeEncrypted: encrypted,
        codeKeyVersion: keyVersion,
        codeLast4: cardCodeLastFour(code),
        status: 'active',
        faceValueMinor: order.amountMinor,
        balanceMinor: order.amountMinor,
        currencyCode: order.currencyCode,
        issuedAt: paidAt,
        expiresAt,
      })
      .returning({ id: giftCards.id });
    if (!card) {
      throw new Error('Failed to insert gift card');
    }

    const currency = order.currencyCode;
    const receivable =
      input.via === 'partner_cash' && input.partnerId
        ? await ensureLedgerAccount(tx, {
            code: `PARTNER_CASH_HELD:${input.partnerId}:${currency}`,
            name: 'Cash collected by partner, owed to the company',
            accountType: 'asset',
            currencyCode: currency,
            partnerId: input.partnerId,
          })
        : await ensureLedgerAccount(tx, {
            code: `PSP_CLEARING:${currency}`,
            name: 'Online payment clearing (stub PSP)',
            accountType: 'asset',
            currencyCode: currency,
          });
    const liability = await ensureLedgerAccount(tx, {
      code: `GIFT_CARD_LIABILITY:${order.merchantId}:${currency}`,
      name: 'Outstanding gift-card balances',
      accountType: 'liability',
      currencyCode: currency,
      merchantId: order.merchantId,
    });

    await postLedgerTransaction(tx, {
      txType: LEDGER_TX_CARD_ISSUE,
      referenceType: 'gift_card',
      referenceId: card.id,
      currencyCode: currency,
      description: `Card issued for order ${order.orderNumber} via ${input.via}`,
      createdByActorId: input.actor.actorId,
      createdByRealm: input.actor.realm,
      lines: [
        { accountId: receivable, direction: 'debit', amountMinor: order.amountMinor, currencyCode: currency },
        { accountId: liability, direction: 'credit', amountMinor: order.amountMinor, currencyCode: currency },
      ],
    });

    await enqueueOutboxEvent(tx, {
      aggregateType: 'order',
      aggregateId: order.id,
      eventType: input.via === 'partner_cash' ? 'ORDER_PAID_BY_PARTNER' : 'ORDER_PAID_ONLINE',
      correlationId: input.meta.correlationId,
      payload: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerId: order.customerId,
        cardId: card.id,
        via: input.via,
        amountMinor: order.amountMinor.toString(),
        currencyCode: currency,
      },
    });

    await this.audit.record(
      {
        action: 'card.issue',
        outcome: 'success',
        actor: input.actor,
        meta: input.meta,
        targetType: 'gift_card',
        targetId: card.id,
        metadata: { orderId: order.id, via: input.via, amountMinor: order.amountMinor.toString() },
      },
      tx,
    );

    return { ok: true, cardId: card.id, customerId: order.customerId, paidAt };
  }
}
