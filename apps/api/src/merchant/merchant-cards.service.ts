import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, sql, type SQL } from 'drizzle-orm';
import type { ActorContext } from '@gifty/config';
import type {
  DeductCardBody,
  DeductionListDto,
  DeductionReceiptDto,
  GiftCardStatus,
  MerchantBranchDto,
  MerchantCardLookupDto,
  SessionUserDto,
} from '@gifty/contracts';
import {
  cardDeductions,
  enqueueOutboxEvent,
  ensureLedgerAccount,
  giftCards,
  merchantBranches,
  merchants,
  postLedgerTransaction,
  runIdempotent,
  userRoles,
  users,
  type DatabaseHandle,
  type DbExecutor,
} from '@gifty/db';
import { hashCardCode, isWellFormedCardCode, maskCardCode, normalizeCardCode } from '@gifty/domain';
import { AuditService } from '../common/audit.service';
import { ApiException, errorBody, type ErrorBody } from '../common/errors';
import { unwrapIdempotent } from '../common/idempotent';
import { RateLimiter } from '../common/rate-limiter';
import type { RequestMeta } from '../common/request-context';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { DATABASE_TOKEN } from '../infra/infra.module';

export const LEDGER_TX_CARD_DEDUCT = 'card_deduct';

const LOOKUP_MAX_INVALID = 10;
const LOOKUP_WINDOW_SECONDS = 900;
const DAMASCUS_DAY_START = sql`(date_trunc('day', now() AT TIME ZONE 'Asia/Damascus') AT TIME ZONE 'Asia/Damascus')`;

interface MerchantScope {
  readonly merchantId: string;
  readonly branchId: string | undefined;
}

/** Cashiers and branch managers are pinned to one branch; merchant admins see the whole merchant. */
function requireScope(actor: ActorContext): MerchantScope {
  if (!actor.merchantId) {
    throw new ApiException(HttpStatus.FORBIDDEN, 'MERCHANT_SCOPE_REQUIRED', 'This account is not assigned to a merchant');
  }
  const branchPinned = actor.role === 'merchant_cashier' || actor.role === 'merchant_branch_manager';
  if (branchPinned && !actor.branchId) {
    throw new ApiException(HttpStatus.FORBIDDEN, 'BRANCH_SCOPE_REQUIRED', 'This account is not assigned to a branch');
  }
  return { merchantId: actor.merchantId, branchId: actor.branchId };
}

function effectiveState(card: typeof giftCards.$inferSelect): MerchantCardLookupDto['state'] {
  // A voided card (its Redeem was cancelled by maker-checker) can never be spent again.
  if (card.status === 'blocked' || card.status === 'voided') return 'blocked';
  if (card.status === 'expired' || card.expiresAt.getTime() <= Date.now()) return 'expired';
  if (card.status === 'fully_used' || card.balanceMinor <= 0n) return 'fully_used';
  return 'valid';
}

@Injectable()
export class MerchantCardsService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async profile(actor: ActorContext): Promise<SessionUserDto> {
    const scope = requireScope(actor);
    const [row] = await this.database.db
      .select({ merchant: merchants, user: users })
      .from(merchants)
      .innerJoin(userRoles, and(eq(userRoles.userId, actor.actorId), eq(userRoles.merchantId, merchants.id)))
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(eq(merchants.id, scope.merchantId))
      .limit(1);
    if (!row) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'MERCHANT_SCOPE_REQUIRED', 'This account is not assigned to a merchant');
    }
    const [branch] = scope.branchId
      ? await this.database.db
          .select()
          .from(merchantBranches)
          .where(and(eq(merchantBranches.id, scope.branchId), eq(merchantBranches.merchantId, scope.merchantId)))
          .limit(1)
      : [];
    return {
      id: actor.actorId,
      realm: 'merchant_staff',
      role: actor.role,
      displayName: row.user.displayName,
      merchantId: row.merchant.id,
      branchId: branch?.id ?? null,
      merchantNameAr: row.merchant.displayNameAr,
      merchantNameEn: row.merchant.displayNameEn,
      branchNameAr: branch?.nameAr ?? null,
      branchNameEn: branch?.nameEn ?? null,
    };
  }

  /** Active branches the actor may act for: their own branch, or every branch for merchant admins. */
  async branches(actor: ActorContext): Promise<{ items: MerchantBranchDto[] }> {
    const scope = requireScope(actor);
    const rows = await this.database.db
      .select()
      .from(merchantBranches)
      .where(
        and(
          eq(merchantBranches.merchantId, scope.merchantId),
          eq(merchantBranches.status, 'active'),
          scope.branchId ? eq(merchantBranches.id, scope.branchId) : undefined,
        ),
      )
      .orderBy(merchantBranches.code);
    return {
      items: rows.map((b) => ({ id: b.id, code: b.code, nameAr: b.nameAr, nameEn: b.nameEn, city: b.city })),
    };
  }

  /**
   * Looks a card up by its code. Only the actor's own merchant's cards resolve; a code that is
   * unknown and a code that belongs to another merchant return the same `invalid` answer so codes
   * cannot be probed across tenants. Every lookup is audited.
   */
  async lookup(actor: ActorContext, rawCode: string, meta: RequestMeta): Promise<MerchantCardLookupDto> {
    const scope = requireScope(actor);
    const failureKey = `merchant-lookup-fail:${actor.actorId}`;
    if (await this.limiter.isBlocked(failureKey, LOOKUP_MAX_INVALID)) {
      await this.audit.record({
        action: 'merchant.card.lookup',
        outcome: 'denied',
        actor,
        meta,
        metadata: { reason: 'rate_limited' },
      });
      throw new ApiException(
        HttpStatus.TOO_MANY_REQUESTS,
        'LOOKUP_TEMPORARILY_LOCKED',
        'Too many invalid codes. Try again in a few minutes.',
      );
    }

    const normalized = normalizeCardCode(rawCode.replace(/^GIFTY[:-]?CARD[:-]?/i, ''));
    const wellFormed = isWellFormedCardCode(normalized);
    const [card] = wellFormed
      ? await this.database.db
          .select()
          .from(giftCards)
          .where(eq(giftCards.codeHash, hashCardCode(this.config.secrets.cardCodePepper, normalized)))
          .limit(1)
      : [];

    if (!card || card.merchantId !== scope.merchantId) {
      await this.limiter.record(failureKey, LOOKUP_WINDOW_SECONDS);
      await this.audit.record({
        action: 'merchant.card.lookup',
        outcome: 'failure',
        actor,
        meta,
        targetType: card ? 'gift_card' : undefined,
        targetId: card?.id,
        metadata: { reason: !wellFormed ? 'malformed' : card ? 'other_merchant' : 'not_found' },
      });
      return { state: 'invalid' };
    }

    const [merchant] = await this.database.db.select().from(merchants).where(eq(merchants.id, card.merchantId)).limit(1);
    const state = effectiveState(card);
    await this.audit.record({
      action: 'merchant.card.lookup',
      outcome: 'success',
      actor,
      meta,
      targetType: 'gift_card',
      targetId: card.id,
      metadata: { state },
    });
    return {
      state,
      cardId: card.id,
      maskedCode: maskCardCode(card.codeLast4),
      status: card.status,
      balanceMinor: card.balanceMinor.toString(),
      faceValueMinor: card.faceValueMinor.toString(),
      currencyCode: card.currencyCode,
      issuedAt: card.issuedAt.toISOString(),
      expiresAt: card.expiresAt.toISOString(),
      merchantNameAr: merchant?.displayNameAr,
      merchantNameEn: merchant?.displayNameEn,
      canDeduct: state === 'valid',
    };
  }

  async deduct(
    actor: ActorContext,
    cardId: string,
    body: DeductCardBody,
    key: string,
    meta: RequestMeta,
  ): Promise<DeductionReceiptDto> {
    const scope = requireScope(actor);
    if (scope.branchId && body.branchId && body.branchId !== scope.branchId) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'BRANCH_SCOPE_VIOLATION', 'You can only deduct at your own branch');
    }
    const branchId = scope.branchId ?? body.branchId;
    if (!branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'BRANCH_REQUIRED', 'A branch is required for this account');
    }
    const amount = BigInt(body.amountMinor);

    const outcome = await runIdempotent<DeductionReceiptDto | ErrorBody>(
      this.database.db,
      {
        actorRealm: 'merchant_staff',
        actorId: actor.actorId,
        endpoint: 'POST /merchant/cards/:id/deduct',
        idempotencyKey: key,
      },
      { cardId, branchId, amountMinor: body.amountMinor, reference: body.reference ?? null },
      async (tx): Promise<{ status: number; body: DeductionReceiptDto | ErrorBody }> => {
        const deny = async (
          status: number,
          code: string,
          message: string,
        ): Promise<{ status: number; body: ErrorBody }> => {
          await this.audit.record(
            {
              action: 'merchant.card.deduct',
              outcome: 'denied',
              actor: { ...actor, branchId },
              meta,
              targetType: 'gift_card',
              targetId: cardId,
              metadata: { reason: code, amountMinor: body.amountMinor },
            },
            tx,
          );
          return { status, body: errorBody(status, code, message) };
        };

        // The merchant filter is part of the locked query: another merchant's card is simply "not found".
        const [card] = await tx
          .select()
          .from(giftCards)
          .where(and(eq(giftCards.id, cardId), eq(giftCards.merchantId, scope.merchantId)))
          .limit(1)
          .for('update');
        if (!card) {
          return deny(404, 'CARD_NOT_FOUND', 'Card not found');
        }

        const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, scope.merchantId)).limit(1);
        const [branch] = await tx
          .select()
          .from(merchantBranches)
          .where(and(eq(merchantBranches.id, branchId), eq(merchantBranches.merchantId, scope.merchantId)))
          .limit(1);
        if (!merchant || merchant.status !== 'active') {
          return deny(403, 'MERCHANT_SUSPENDED', 'Merchant is not active');
        }
        if (!branch || branch.status !== 'active') {
          return deny(403, 'BRANCH_NOT_ACTIVE', 'Branch not found or not active');
        }

        const state = effectiveState(card);
        if (state === 'blocked') return deny(409, 'CARD_BLOCKED', 'This card is blocked');
        if (state === 'expired') return deny(409, 'CARD_EXPIRED', 'This card has expired');
        if (state === 'fully_used') return deny(409, 'CARD_FULLY_USED', 'This card has no balance left');
        if (amount > card.balanceMinor) {
          return deny(409, 'INSUFFICIENT_BALANCE', 'The amount exceeds the card balance');
        }

        const balanceAfter = card.balanceMinor - amount;
        const nextStatus: GiftCardStatus = balanceAfter === 0n ? 'fully_used' : 'partially_used';
        const spentAt = new Date();
        await tx
          .update(giftCards)
          .set({ balanceMinor: balanceAfter, status: nextStatus, updatedAt: spentAt })
          .where(eq(giftCards.id, card.id));

        const currency = card.currencyCode;
        const liability = await ensureLedgerAccount(tx, {
          code: `GIFT_CARD_LIABILITY:${card.merchantId}:${currency}`,
          name: 'Outstanding gift-card balances',
          accountType: 'liability',
          currencyCode: currency,
          merchantId: card.merchantId,
        });
        const payable = await ensureLedgerAccount(tx, {
          code: `MERCHANT_SETTLEMENT_PAYABLE:${card.merchantId}:${currency}`,
          name: 'Owed to the merchant for card redemptions',
          accountType: 'liability',
          currencyCode: currency,
          merchantId: card.merchantId,
        });
        const { transactionId } = await postLedgerTransaction(tx, {
          txType: LEDGER_TX_CARD_DEDUCT,
          referenceType: 'gift_card',
          referenceId: card.id,
          currencyCode: currency,
          description: `Card deduction at branch ${branch.code}`,
          createdByActorId: actor.actorId,
          createdByRealm: 'merchant_staff',
          lines: [
            { accountId: liability, direction: 'debit', amountMinor: amount, currencyCode: currency },
            { accountId: payable, direction: 'credit', amountMinor: amount, currencyCode: currency },
          ],
        });

        const [deduction] = await tx
          .insert(cardDeductions)
          .values({
            giftCardId: card.id,
            merchantId: card.merchantId,
            branchId: branch.id,
            deductedByUserId: actor.actorId,
            amountMinor: amount,
            balanceBeforeMinor: card.balanceMinor,
            balanceAfterMinor: balanceAfter,
            currencyCode: currency,
            spentAt,
            reference: body.reference,
            ledgerTransactionId: transactionId,
            idempotencyKey: key,
          })
          .returning();
        if (!deduction) {
          throw new Error('Failed to insert card deduction');
        }

        await this.audit.record(
          {
            action: 'merchant.card.deduct',
            outcome: 'success',
            actor: { ...actor, branchId: branch.id },
            meta,
            targetType: 'gift_card',
            targetId: card.id,
            metadata: {
              deductionId: deduction.id,
              receiptNumber: deduction.receiptNumber,
              amountMinor: amount.toString(),
              balanceAfterMinor: balanceAfter.toString(),
              currencyCode: currency,
              branchId: branch.id,
              ledgerTransactionId: transactionId,
            },
          },
          tx,
        );
        await enqueueOutboxEvent(tx, {
          aggregateType: 'gift_card',
          aggregateId: card.id,
          eventType: 'CARD_DEDUCTED',
          correlationId: meta.correlationId,
          payload: {
            cardId: card.id,
            customerId: card.ownerCustomerId,
            deductionId: deduction.id,
            amountMinor: amount.toString(),
            balanceAfterMinor: balanceAfter.toString(),
            currencyCode: currency,
          },
        });

        const receipt = await this.loadReceipt(tx, { deductionId: deduction.id, merchantId: scope.merchantId });
        if (!receipt) {
          throw new Error('Failed to load the deduction receipt');
        }
        return { status: 200, body: receipt };
      },
    );

    return unwrapIdempotent(outcome);
  }

  async getReceipt(actor: ActorContext, deductionId: string, meta: RequestMeta): Promise<DeductionReceiptDto> {
    const scope = requireScope(actor);
    const receipt = await this.loadReceipt(this.database.db, {
      deductionId,
      merchantId: scope.merchantId,
      branchId: scope.branchId,
    });
    if (!receipt) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'DEDUCTION_NOT_FOUND', 'Deduction not found');
    }
    await this.audit.record({
      action: 'merchant.receipt.view',
      outcome: 'success',
      actor,
      meta,
      targetType: 'card_deduction',
      targetId: deductionId,
    });
    return receipt;
  }

  async list(actor: ActorContext): Promise<DeductionListDto> {
    const scope = requireScope(actor);
    const scopeFilter = and(
      eq(cardDeductions.merchantId, scope.merchantId),
      scope.branchId ? eq(cardDeductions.branchId, scope.branchId) : undefined,
    );
    const items = await this.queryReceipts(this.database.db, scopeFilter, 50);
    const [today] = await this.database.db
      .select({ total: sql<string>`COALESCE(SUM(${cardDeductions.amountMinor}), 0)` })
      .from(cardDeductions)
      .where(and(scopeFilter, gte(cardDeductions.spentAt, sql`${DAMASCUS_DAY_START}`)));
    return {
      items,
      todayTotalMinor: today?.total ?? '0',
      currencyCode: items[0]?.currencyCode ?? 'SYP',
    };
  }

  private async loadReceipt(
    ex: DbExecutor,
    input: { deductionId: string; merchantId: string; branchId?: string | undefined },
  ): Promise<DeductionReceiptDto | null> {
    const [receipt] = await this.queryReceipts(
      ex,
      and(
        eq(cardDeductions.id, input.deductionId),
        eq(cardDeductions.merchantId, input.merchantId),
        input.branchId ? eq(cardDeductions.branchId, input.branchId) : undefined,
      ),
      1,
    );
    return receipt ?? null;
  }

  private async queryReceipts(ex: DbExecutor, where: SQL | undefined, limit: number): Promise<DeductionReceiptDto[]> {
    const rows = await ex
      .select({
        deduction: cardDeductions,
        card: giftCards,
        merchant: merchants,
        branch: merchantBranches,
        cashier: users,
      })
      .from(cardDeductions)
      .innerJoin(giftCards, eq(giftCards.id, cardDeductions.giftCardId))
      .innerJoin(merchants, eq(merchants.id, cardDeductions.merchantId))
      .innerJoin(merchantBranches, eq(merchantBranches.id, cardDeductions.branchId))
      .innerJoin(users, eq(users.id, cardDeductions.deductedByUserId))
      .where(where)
      .orderBy(desc(cardDeductions.spentAt), desc(cardDeductions.id))
      .limit(limit);
    return rows.map(({ deduction, card, merchant, branch, cashier }) => ({
      deductionId: deduction.id,
      receiptNumber: deduction.receiptNumber,
      cardId: card.id,
      maskedCode: maskCardCode(card.codeLast4),
      amountMinor: deduction.amountMinor.toString(),
      balanceBeforeMinor: deduction.balanceBeforeMinor.toString(),
      balanceAfterMinor: deduction.balanceAfterMinor.toString(),
      currencyCode: deduction.currencyCode,
      spentAt: deduction.spentAt.toISOString(),
      reference: deduction.reference,
      merchantNameAr: merchant.displayNameAr,
      merchantNameEn: merchant.displayNameEn,
      branchId: branch.id,
      branchNameAr: branch.nameAr,
      branchNameEn: branch.nameEn,
      cashierName: cashier.displayName,
      cardStatus: deduction.balanceAfterMinor === 0n ? 'fully_used' : 'partially_used',
    }));
  }
}
