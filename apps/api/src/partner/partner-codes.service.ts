import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import type { ActorContext } from '@gifty/config';
import type {
  PartnerLookupDto,
  PartnerLookupState,
  RedeemResultDto,
  RedemptionListDto,
} from '@gifty/contracts';
import {
  enqueueOutboxEvent,
  merchants,
  orders,
  partnerPaymentCodes,
  partnerShops,
  partners,
  runIdempotent,
  users,
  type DatabaseHandle,
} from '@gifty/db';
import { isWellFormedPaymentCode, maskPersonName, normalizePaymentCode } from '@gifty/domain';
import { CardIssuanceService } from '../cards/card-issuance.service';
import { AuditService } from '../common/audit.service';
import { ApiException, errorBody, type ErrorBody } from '../common/errors';
import { unwrapIdempotent } from '../common/idempotent';
import { RateLimiter } from '../common/rate-limiter';
import type { RequestMeta } from '../common/request-context';
import { effectiveCodeStatus } from '../commerce/dto';
import { DATABASE_TOKEN } from '../infra/infra.module';

const LOOKUP_MAX_INVALID = 10;
const LOOKUP_WINDOW_SECONDS = 900;
const DAMASCUS_DAY_START = sql`(date_trunc('day', now() AT TIME ZONE 'Asia/Damascus') AT TIME ZONE 'Asia/Damascus')`;

interface PartnerScope {
  readonly partnerId: string;
  readonly shopId: string;
}

function requireScope(actor: ActorContext): PartnerScope {
  if (!actor.partnerId || !actor.shopId) {
    throw new ApiException(HttpStatus.FORBIDDEN, 'SHOP_SCOPE_REQUIRED', 'This account is not assigned to a shop');
  }
  return { partnerId: actor.partnerId, shopId: actor.shopId };
}

@Injectable()
export class PartnerCodesService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    private readonly issuance: CardIssuanceService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async lookup(actor: ActorContext, rawCode: string, meta: RequestMeta): Promise<PartnerLookupDto> {
    const scope = requireScope(actor);
    const failureKey = `partner-lookup-fail:${actor.actorId}`;
    if (await this.limiter.isBlocked(failureKey, LOOKUP_MAX_INVALID)) {
      throw new ApiException(
        HttpStatus.TOO_MANY_REQUESTS,
        'LOOKUP_TEMPORARILY_LOCKED',
        'Too many invalid codes. Try again in a few minutes.',
      );
    }

    const normalized = normalizePaymentCode(rawCode.replace(/^GIFTY[:-]?PAY[:-]?/i, ''));
    const found = isWellFormedPaymentCode(normalized)
      ? await this.database.db
          .select({ code: partnerPaymentCodes, order: orders, merchant: merchants, customer: users })
          .from(partnerPaymentCodes)
          .innerJoin(orders, eq(orders.id, partnerPaymentCodes.orderId))
          .innerJoin(merchants, eq(merchants.id, orders.merchantId))
          .innerJoin(users, eq(users.id, orders.customerId))
          .where(eq(partnerPaymentCodes.code, normalized))
          .limit(1)
      : [];
    const row = found[0];

    let state: PartnerLookupState = 'invalid';
    let dto: PartnerLookupDto = { state: 'invalid' };

    if (row) {
      state = effectiveCodeStatus(row.code);
      const redeemedHere = row.code.redeemedPartnerId === scope.partnerId;
      const showDetails = (state !== 'paid' && state !== 'voided') || redeemedHere;
      dto = showDetails
        ? {
            state,
            paymentCodeId: row.code.id,
            code: row.code.code,
            amountMinor: row.code.amountMinor.toString(),
            currencyCode: row.code.currencyCode,
            orderNumber: row.order.orderNumber,
            merchantNameAr: row.merchant.displayNameAr,
            merchantNameEn: row.merchant.displayNameEn,
            customerMaskedName: maskPersonName(row.customer.displayName),
            expiresAt: row.code.expiresAt.toISOString(),
          }
        : { state };
    } else {
      await this.limiter.record(failureKey, LOOKUP_WINDOW_SECONDS);
    }

    await this.audit.record({
      action: 'partner.code.lookup',
      outcome: row ? 'success' : 'failure',
      actor,
      meta,
      targetType: 'partner_payment_code',
      targetId: row?.code.id,
      metadata: { state },
    });
    return dto;
  }

  async redeem(
    actor: ActorContext,
    paymentCodeId: string,
    key: string,
    meta: RequestMeta,
  ): Promise<RedeemResultDto> {
    const scope = requireScope(actor);

    const outcome = await runIdempotent<RedeemResultDto | ErrorBody>(
      this.database.db,
      {
        actorRealm: 'partner_staff',
        actorId: actor.actorId,
        endpoint: 'POST /partner/payment-codes/:id/redeem',
        idempotencyKey: key,
      },
      { paymentCodeId, shopId: scope.shopId },
      async (tx): Promise<{ status: number; body: RedeemResultDto | ErrorBody }> => {
        const deny = async (
          status: number,
          code: string,
          message: string,
        ): Promise<{ status: number; body: ErrorBody }> => {
          await this.audit.record(
            {
              action: 'partner.code.redeem',
              outcome: 'denied',
              actor,
              meta,
              targetType: 'partner_payment_code',
              targetId: paymentCodeId,
              metadata: { reason: code },
            },
            tx,
          );
          return { status, body: errorBody(status, code, message) };
        };

        // Lock order is always code -> partner, so concurrent redeems serialize without deadlocking.
        const [code] = await tx
          .select()
          .from(partnerPaymentCodes)
          .where(eq(partnerPaymentCodes.id, paymentCodeId))
          .limit(1)
          .for('update');
        if (!code) {
          return { status: 404, body: errorBody(404, 'PAYMENT_CODE_NOT_FOUND', 'Payment code not found') };
        }
        if (code.status === 'paid') {
          return deny(409, 'ALREADY_REDEEMED', 'This payment code was already redeemed');
        }
        if (code.status === 'cancelled') {
          return deny(409, 'PAYMENT_CODE_CANCELLED', 'This payment code was cancelled');
        }
        if (code.status === 'voided') {
          return deny(409, 'PAYMENT_CODE_VOIDED', 'This payment code was voided by the company');
        }
        if (code.status === 'expired' || code.expiresAt.getTime() <= Date.now()) {
          await tx
            .update(partnerPaymentCodes)
            .set({ status: 'expired', updatedAt: new Date() })
            .where(and(eq(partnerPaymentCodes.id, code.id), eq(partnerPaymentCodes.status, 'pending')));
          await tx
            .update(orders)
            .set({ status: 'expired', updatedAt: new Date() })
            .where(and(eq(orders.id, code.orderId), eq(orders.status, 'pending_payment')));
          return deny(409, 'PAYMENT_CODE_EXPIRED', 'This payment code has expired');
        }

        const [partner] = await tx
          .select()
          .from(partners)
          .where(eq(partners.id, scope.partnerId))
          .limit(1)
          .for('update');
        const [shop] = await tx
          .select()
          .from(partnerShops)
          .where(and(eq(partnerShops.id, scope.shopId), eq(partnerShops.partnerId, scope.partnerId)))
          .limit(1);
        if (!partner || partner.status !== 'active' || !shop || shop.status !== 'active') {
          return deny(403, 'PARTNER_SUSPENDED', 'Partner or shop is not active');
        }

        if (partner.dailyCashLimitMinor <= 0n || partner.totalCashLimitMinor <= 0n) {
          return deny(403, 'CASH_LIMIT_NOT_CONFIGURED', 'Cash collection limits are not configured for this partner');
        }
        const [totals] = await tx
          .select({
            today: sql<string>`COALESCE(SUM(${partnerPaymentCodes.amountMinor}) FILTER (WHERE ${partnerPaymentCodes.redeemedAt} >= ${DAMASCUS_DAY_START}), 0)`,
            total: sql<string>`COALESCE(SUM(${partnerPaymentCodes.amountMinor}), 0)`,
          })
          .from(partnerPaymentCodes)
          .where(
            and(eq(partnerPaymentCodes.status, 'paid'), eq(partnerPaymentCodes.redeemedPartnerId, partner.id)),
          );
        const today = BigInt(totals?.today ?? '0');
        const total = BigInt(totals?.total ?? '0');
        if (today + code.amountMinor > partner.dailyCashLimitMinor || total + code.amountMinor > partner.totalCashLimitMinor) {
          return deny(409, 'CASH_LIMIT_EXCEEDED', 'This collection would exceed the partner cash limit');
        }

        const [orderRow] = await tx.select().from(orders).where(eq(orders.id, code.orderId)).limit(1).for('update');
        if (!orderRow) {
          return { status: 404, body: errorBody(404, 'ORDER_NOT_FOUND', 'Order not found') };
        }
        const confirmed = await this.issuance.confirmPaymentAndIssueCard(tx, {
          orderId: orderRow.id,
          via: 'partner_cash',
          paymentMethod: 'partner_cash',
          partnerId: partner.id,
          actor,
          meta,
        });
        if (!confirmed.ok) {
          return deny(409, 'ORDER_NOT_PAYABLE', 'The order can no longer be paid');
        }

        await tx
          .update(partnerPaymentCodes)
          .set({
            status: 'paid',
            redeemedAt: confirmed.paidAt,
            redeemedByUserId: actor.actorId,
            redeemedShopId: shop.id,
            redeemedPartnerId: partner.id,
            updatedAt: confirmed.paidAt,
          })
          .where(eq(partnerPaymentCodes.id, code.id));

        await this.audit.record(
          {
            action: 'partner.code.redeem',
            outcome: 'success',
            actor,
            meta,
            targetType: 'partner_payment_code',
            targetId: code.id,
            metadata: {
              orderId: orderRow.id,
              orderNumber: orderRow.orderNumber,
              amountMinor: code.amountMinor.toString(),
              currencyCode: code.currencyCode,
              shopId: shop.id,
              cardId: confirmed.cardId,
            },
          },
          tx,
        );
        await enqueueOutboxEvent(tx, {
          aggregateType: 'partner_payment_code',
          aggregateId: code.id,
          eventType: 'PARTNER_CODE_REDEEMED',
          correlationId: meta.correlationId,
          payload: { paymentCodeId: code.id, orderId: orderRow.id, shopId: shop.id, partnerId: partner.id },
        });

        return {
          status: 200,
          body: {
            paymentCodeId: code.id,
            orderId: orderRow.id,
            orderNumber: orderRow.orderNumber,
            amountMinor: code.amountMinor.toString(),
            currencyCode: code.currencyCode,
            redeemedAt: confirmed.paidAt.toISOString(),
            cardId: confirmed.cardId,
          },
        };
      },
    );

    return unwrapIdempotent(outcome);
  }

  async listRedemptions(actor: ActorContext): Promise<RedemptionListDto> {
    const shopScoped = actor.role !== 'partner_admin';
    if (!actor.partnerId || (shopScoped && !actor.shopId)) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'SHOP_SCOPE_REQUIRED', 'This account is not assigned to a shop');
    }
    const scopeFilter = and(
      eq(partnerPaymentCodes.status, 'paid'),
      eq(partnerPaymentCodes.redeemedPartnerId, actor.partnerId),
      shopScoped && actor.shopId ? eq(partnerPaymentCodes.redeemedShopId, actor.shopId) : undefined,
    );

    const rows = await this.database.db
      .select({ code: partnerPaymentCodes, orderNumber: orders.orderNumber })
      .from(partnerPaymentCodes)
      .innerJoin(orders, eq(orders.id, partnerPaymentCodes.orderId))
      .where(scopeFilter)
      .orderBy(desc(partnerPaymentCodes.redeemedAt))
      .limit(50);

    const [today] = await this.database.db
      .select({ total: sql<string>`COALESCE(SUM(${partnerPaymentCodes.amountMinor}), 0)` })
      .from(partnerPaymentCodes)
      .where(and(scopeFilter, gte(partnerPaymentCodes.redeemedAt, sql`${DAMASCUS_DAY_START}`)));

    return {
      items: rows.map(({ code, orderNumber }) => ({
        paymentCodeId: code.id,
        orderNumber,
        amountMinor: code.amountMinor.toString(),
        currencyCode: code.currencyCode,
        redeemedAt: (code.redeemedAt as Date).toISOString(),
        shopId: code.redeemedShopId as string,
      })),
      todayTotalMinor: today?.total ?? '0',
      currencyCode: rows[0]?.code.currencyCode ?? 'SYP',
    };
  }
}
