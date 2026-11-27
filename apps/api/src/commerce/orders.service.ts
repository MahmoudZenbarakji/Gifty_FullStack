import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gt } from 'drizzle-orm';
import type { ActorContext } from '@gifty/config';
import type { CreateOrderBody, OrderDto, PayOnlineBody, StubPaymentOutcomeBody } from '@gifty/contracts';
import {
  giftCardProducts,
  merchants,
  orders,
  partnerPaymentCodes,
  paymentIntents,
  runIdempotent,
  type DatabaseHandle,
  type DbTransaction,
} from '@gifty/db';
import { generateOrderNumber, generatePaymentCode } from '@gifty/domain';
import { createMoney } from '@gifty/config';
import { AuditService } from '../common/audit.service';
import { ApiException, errorBody, type ErrorBody } from '../common/errors';
import { unwrapIdempotent } from '../common/idempotent';
import { RateLimiter } from '../common/rate-limiter';
import type { RequestMeta } from '../common/request-context';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { PaymentWebhookService } from '../payments/payment-webhook.service';
import { StubPaymentProvider } from '../payments/stub-payment.provider';
import { loadOrderDtos, loadOwnedOrderDto } from './dto';

type HandlerResult<T> = Promise<{ status: number; body: T | ErrorBody }>;

@Injectable()
export class OrdersService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    private readonly provider: StubPaymentProvider,
    private readonly webhooks: PaymentWebhookService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async list(actor: ActorContext): Promise<{ items: OrderDto[] }> {
    return { items: await loadOrderDtos(this.database.db, eq(orders.customerId, actor.actorId)) };
  }

  async get(actor: ActorContext, orderId: string): Promise<OrderDto> {
    const dto = await loadOwnedOrderDto(this.database.db, orderId, actor.actorId);
    if (!dto) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'ORDER_NOT_FOUND', 'Order not found');
    }
    return dto;
  }

  async create(actor: ActorContext, body: CreateOrderBody, key: string, meta: RequestMeta): Promise<OrderDto> {
    await this.limiter.hit({ key: `order-create:${actor.actorId}`, limit: 20, windowSeconds: 3600 });

    const outcome = await runIdempotent<OrderDto | ErrorBody>(
      this.database.db,
      { actorRealm: 'customer', actorId: actor.actorId, endpoint: 'POST /orders', idempotencyKey: key },
      body,
      async (tx): HandlerResult<OrderDto> => {
        const [row] = await tx
          .select({ product: giftCardProducts, merchant: merchants })
          .from(giftCardProducts)
          .innerJoin(merchants, eq(merchants.id, giftCardProducts.merchantId))
          .where(eq(giftCardProducts.id, body.productId))
          .limit(1);
        if (!row || row.product.status !== 'active' || row.merchant.status !== 'active') {
          return { status: 404, body: errorBody(404, 'PRODUCT_NOT_FOUND', 'Gift card product not found') };
        }
        const { product } = row;
        const amount = BigInt(body.amountMinor);
        const fixed = ((product.fixedAmountsJson as string[]) ?? []).map((v) => BigInt(v));
        const isFixed = fixed.includes(amount);
        const inRange = amount >= product.minAmountMinor && amount <= product.maxAmountMinor;
        if (!isFixed && !(product.allowCustomAmount && inRange)) {
          return { status: 422, body: errorBody(422, 'INVALID_AMOUNT', 'Amount is not allowed for this gift card') };
        }

        const [pending] = await tx
          .select({ n: count() })
          .from(orders)
          .where(
            and(
              eq(orders.customerId, actor.actorId),
              eq(orders.status, 'pending_payment'),
              gt(orders.createdAt, new Date(Date.now() - 86_400_000)),
            ),
          );
        if ((pending?.n ?? 0) >= this.config.env.MAX_PENDING_ORDERS_PER_CUSTOMER) {
          return {
            status: 409,
            body: errorBody(409, 'TOO_MANY_PENDING_ORDERS', 'Too many unpaid orders; pay or wait for them to expire'),
          };
        }

        let orderId: string | undefined;
        for (let attempt = 0; attempt < 5 && !orderId; attempt += 1) {
          const [inserted] = await tx
            .insert(orders)
            .values({
              orderNumber: generateOrderNumber(),
              customerId: actor.actorId,
              productId: product.id,
              merchantId: product.merchantId,
              amountMinor: createMoney(amount, product.currencyCode).amountMinor,
              currencyCode: product.currencyCode,
            })
            .onConflictDoNothing({ target: orders.orderNumber })
            .returning({ id: orders.id });
          orderId = inserted?.id;
        }
        if (!orderId) {
          throw new Error('Could not allocate a unique order number');
        }
        await this.audit.record(
          {
            action: 'order.create',
            outcome: 'success',
            actor,
            meta,
            targetType: 'order',
            targetId: orderId,
            metadata: { productId: product.id, amountMinor: body.amountMinor },
          },
          tx,
        );
        const dto = await loadOwnedOrderDto(tx, orderId, actor.actorId);
        return { status: 201, body: dto as OrderDto };
      },
    );
    return unwrapIdempotent(outcome);
  }

  async payOnline(
    actor: ActorContext,
    orderId: string,
    body: PayOnlineBody,
    key: string,
  ): Promise<OrderDto> {
    await this.limiter.hit({ key: `order-pay:${actor.actorId}`, limit: 30, windowSeconds: 3600 });

    const outcome = await runIdempotent<OrderDto | ErrorBody>(
      this.database.db,
      { actorRealm: 'customer', actorId: actor.actorId, endpoint: 'POST /orders/:id/pay/online', idempotencyKey: key },
      { orderId, ...body },
      async (tx): HandlerResult<OrderDto> => {
        const order = await this.lockOwnedOrder(tx, orderId, actor.actorId);
        if (!order) {
          return { status: 404, body: errorBody(404, 'ORDER_NOT_FOUND', 'Order not found') };
        }
        if (order.status !== 'pending_payment') {
          return { status: 409, body: errorBody(409, 'ORDER_NOT_PAYABLE', 'Order is not awaiting payment') };
        }
        if (order.paymentMethod === 'partner_cash') {
          return {
            status: 409,
            body: errorBody(409, 'PAY_AT_PARTNER_SELECTED', 'This order is set to be paid at a partner shop'),
          };
        }
        const initiated = await this.provider.initiatePayment({
          orderId: order.id,
          rail: body.rail,
          amountMinor: createMoney(order.amountMinor, order.currencyCode).amountMinor,
          currencyCode: order.currencyCode,
          idempotencyKey: key,
        });
        await tx.insert(paymentIntents).values({
          orderId: order.id,
          provider: initiated.provider,
          rail: initiated.rail,
          mode: initiated.mode,
          providerIntentId: initiated.providerIntentId,
          status: 'initiated',
          amountMinor: order.amountMinor,
          currencyCode: order.currencyCode,
        });
        await tx.update(orders).set({ paymentMethod: body.rail, updatedAt: new Date() }).where(eq(orders.id, order.id));
        const dto = await loadOwnedOrderDto(tx, order.id, actor.actorId);
        return { status: 200, body: dto as OrderDto };
      },
    );
    return unwrapIdempotent(outcome);
  }

  /**
   * Stub-mode only: plays the role of the PSP by sending OUR webhook endpoint's pipeline a signed
   * event. Event ids are derived from the intent, so repeating the call is harmless.
   */
  async simulateOnlinePayment(
    actor: ActorContext,
    orderId: string,
    body: StubPaymentOutcomeBody,
    meta: RequestMeta,
  ): Promise<OrderDto> {
    await this.get(actor, orderId);
    const [intent] = await this.database.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.orderId, orderId))
      .orderBy(desc(paymentIntents.createdAt))
      .limit(1);
    if (!intent) {
      throw new ApiException(HttpStatus.CONFLICT, 'NO_PAYMENT_INTENT', 'No payment is in progress for this order');
    }
    const { rawBody, signature } = this.provider.signSimulatedEvent({
      id: `evt_stub_${intent.id}_${body.outcome}`,
      type: body.outcome === 'succeeded' ? 'payment.succeeded' : 'payment.failed',
      providerIntentId: intent.providerIntentId,
      amountMinor: intent.amountMinor.toString(),
      currencyCode: intent.currencyCode,
    });
    await this.webhooks.ingest(this.provider.name, rawBody, signature, meta);
    return this.get(actor, orderId);
  }

  async payAtPartner(actor: ActorContext, orderId: string, key: string): Promise<OrderDto> {
    if (!this.config.env.PARTNER_CASH_ENABLED) {
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, 'PARTNER_CASH_DISABLED', 'Pay at partner shop is unavailable');
    }
    await this.limiter.hit({ key: `order-pay:${actor.actorId}`, limit: 30, windowSeconds: 3600 });

    const outcome = await runIdempotent<OrderDto | ErrorBody>(
      this.database.db,
      {
        actorRealm: 'customer',
        actorId: actor.actorId,
        endpoint: 'POST /orders/:id/pay/partner-cash',
        idempotencyKey: key,
      },
      { orderId },
      async (tx): HandlerResult<OrderDto> => {
        const order = await this.lockOwnedOrder(tx, orderId, actor.actorId);
        if (!order) {
          return { status: 404, body: errorBody(404, 'ORDER_NOT_FOUND', 'Order not found') };
        }
        if (order.status !== 'pending_payment') {
          return { status: 409, body: errorBody(409, 'ORDER_NOT_PAYABLE', 'Order is not awaiting payment') };
        }
        const [existing] = await tx
          .select()
          .from(partnerPaymentCodes)
          .where(eq(partnerPaymentCodes.orderId, order.id))
          .limit(1);
        if (existing) {
          if (existing.status === 'pending' && existing.expiresAt.getTime() > Date.now()) {
            const dto = await loadOwnedOrderDto(tx, order.id, actor.actorId);
            return { status: 200, body: dto as OrderDto };
          }
          return { status: 409, body: errorBody(409, 'PAYMENT_CODE_EXPIRED', 'The payment code has expired') };
        }
        const [intent] = await tx
          .select({ id: paymentIntents.id })
          .from(paymentIntents)
          .where(and(eq(paymentIntents.orderId, order.id), eq(paymentIntents.status, 'initiated')))
          .limit(1);
        if (intent) {
          return {
            status: 409,
            body: errorBody(409, 'ONLINE_PAYMENT_IN_PROGRESS', 'An online payment is already in progress for this order'),
          };
        }

        const expiresAt = new Date(Date.now() + this.config.env.PAYMENT_CODE_TTL_MINUTES * 60_000);
        let created = false;
        for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
          const inserted = await tx
            .insert(partnerPaymentCodes)
            .values({
              orderId: order.id,
              code: generatePaymentCode(),
              status: 'pending',
              amountMinor: order.amountMinor,
              currencyCode: order.currencyCode,
              expiresAt,
            })
            .onConflictDoNothing({ target: partnerPaymentCodes.code })
            .returning({ id: partnerPaymentCodes.id });
          created = inserted.length > 0;
        }
        if (!created) {
          throw new Error('Could not allocate a unique payment code');
        }
        await tx
          .update(orders)
          .set({ paymentMethod: 'partner_cash', updatedAt: new Date() })
          .where(eq(orders.id, order.id));
        const dto = await loadOwnedOrderDto(tx, order.id, actor.actorId);
        return { status: 200, body: dto as OrderDto };
      },
    );
    return unwrapIdempotent(outcome);
  }

  private async lockOwnedOrder(tx: DbTransaction, orderId: string, customerId: string) {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.customerId, customerId)))
      .limit(1)
      .for('update');
    return order ?? null;
  }
}
