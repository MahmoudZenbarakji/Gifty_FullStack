import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, like, or, sql, type SQL } from 'drizzle-orm';
import { hasPermission, ROLE_PERMISSIONS, type ActorContext } from '@gifty/config';
import type {
  AdminCardDetailDto,
  AdminCardSummaryDto,
  AdminCustomerDto,
  AdminOrderDto,
  AdminOverviewDto,
  AdminProfileDto,
  AuditLogDto,
  ListDto,
  MoneyByCurrencyDto,
  OrderStatus,
} from '@gifty/contracts';
import {
  approvalRequests,
  auditLogs,
  cardBalanceCorrections,
  cardDeductions,
  checkLedgerInvariants,
  giftCards,
  ledgerAccounts,
  ledgerEntries,
  ledgerTransactions,
  merchantBranches,
  merchants,
  orders,
  partnerPaymentCodes,
  partnerShops,
  partners,
  users,
  type DatabaseHandle,
} from '@gifty/db';
import {
  hashCardCode,
  isWellFormedCardCode,
  maskDestination,
  maskPersonName,
  normalizeCardCode,
} from '@gifty/domain';
import { toCardSummary } from '../commerce/dto';
import { AuditService } from '../common/audit.service';
import { ApiException } from '../common/errors';
import { RateLimiter } from '../common/rate-limiter';
import type { RequestMeta } from '../common/request-context';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { ApprovalsService } from './approvals.service';

const SEARCH_LIMIT_PER_WINDOW = 60;
const SEARCH_WINDOW_SECONDS = 600;

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/**
 * Read-only company views. Customer contact details and card codes are always masked; a card is
 * found by its full code through the same keyed hash the merchant lookup uses, so the API never
 * stores or returns a plaintext code. Searches are rate-limited and audited.
 */
@Injectable()
export class AdminReadService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    private readonly approvals: ApprovalsService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async profile(actor: ActorContext): Promise<AdminProfileDto> {
    const [user] = await this.database.db.select().from(users).where(eq(users.id, actor.actorId)).limit(1);
    return {
      id: actor.actorId,
      realm: 'company_admin',
      role: actor.role,
      displayName: user?.displayName ?? null,
      email: user?.email ?? null,
      permissions: ROLE_PERMISSIONS[actor.role],
      idleTimeoutMinutes: this.config.env.ADMIN_SESSION_IDLE_MINUTES,
    };
  }

  async overview(): Promise<AdminOverviewDto> {
    const db = this.database.db;
    const [[customers], [cards], orderCounts, [pending], liability, cashHeld, invariants] = await Promise.all([
      db.select({ n: count() }).from(users).where(eq(users.realm, 'customer')),
      db
        .select({
          issued: count(),
          withBalance: sql<number>`COUNT(*) FILTER (WHERE ${giftCards.balanceMinor} > 0 AND ${giftCards.status} NOT IN ('blocked', 'voided'))`,
        })
        .from(giftCards),
      db.select({ status: orders.status, n: count() }).from(orders).groupBy(orders.status),
      db.select({ n: count() }).from(approvalRequests).where(eq(approvalRequests.status, 'pending')),
      this.ledgerTotals('GIFT_CARD_LIABILITY:%', 'credit'),
      this.ledgerTotals('PARTNER_CASH_HELD:%', 'debit'),
      checkLedgerInvariants(db),
    ]);
    const byStatus = new Map(orderCounts.map((row) => [row.status, Number(row.n)]));
    return {
      customers: Number(customers?.n ?? 0),
      cardsIssued: Number(cards?.issued ?? 0),
      cardsWithBalance: Number(cards?.withBalance ?? 0),
      ordersPaid: byStatus.get('paid') ?? 0,
      ordersPending: byStatus.get('pending_payment') ?? 0,
      outstandingLiability: liability,
      partnerCashHeld: cashHeld,
      pendingApprovals: Number(pending?.n ?? 0),
      ledger: { ok: invariants.ok, findings: invariants.findings.length },
      generatedAt: new Date().toISOString(),
    };
  }

  /** Net ledger balance per currency over accounts matching `codePattern`, on their normal side. */
  private async ledgerTotals(codePattern: string, normalSide: 'debit' | 'credit'): Promise<MoneyByCurrencyDto[]> {
    const sign = normalSide === 'credit' ? sql`CASE ${ledgerEntries.direction} WHEN 'credit' THEN 1 ELSE -1 END` : sql`CASE ${ledgerEntries.direction} WHEN 'debit' THEN 1 ELSE -1 END`;
    const rows = await this.database.db
      .select({
        currencyCode: ledgerAccounts.currencyCode,
        total: sql<string>`COALESCE(SUM(${ledgerEntries.amountMinor} * ${sign}), 0)::text`,
      })
      .from(ledgerAccounts)
      .innerJoin(ledgerEntries, eq(ledgerEntries.accountId, ledgerAccounts.id))
      .where(like(ledgerAccounts.code, codePattern))
      .groupBy(ledgerAccounts.currencyCode)
      .orderBy(ledgerAccounts.currencyCode);
    return rows.map((row) => ({ currencyCode: row.currencyCode, amountMinor: row.total }));
  }

  async customers(actor: ActorContext, query: string | undefined, meta: RequestMeta): Promise<ListDto<AdminCustomerDto>> {
    const q = query?.trim() ?? '';
    let filter: SQL | undefined = eq(users.realm, 'customer');
    if (q.length > 0) {
      await this.limiter.hit({ key: `admin-search:${actor.actorId}`, limit: SEARCH_LIMIT_PER_WINDOW, windowSeconds: SEARCH_WINDOW_SECONDS });
      const pattern = `%${escapeLike(q.slice(0, 64))}%`;
      filter = and(filter, or(ilike(users.displayName, pattern), ilike(users.email, pattern), like(users.phone, pattern)));
      await this.audit.record({
        action: 'admin.customer.search',
        outcome: 'success',
        actor,
        meta,
        metadata: { queryLength: q.length },
      });
    }
    const cardCount = this.database.db
      .select({ owner: giftCards.ownerCustomerId, n: count().as('cards_n') })
      .from(giftCards)
      .groupBy(giftCards.ownerCustomerId)
      .as('card_counts');
    const orderCount = this.database.db
      .select({ customer: orders.customerId, n: count().as('orders_n') })
      .from(orders)
      .groupBy(orders.customerId)
      .as('order_counts');
    const rows = await this.database.db
      .select({ user: users, cards: cardCount.n, orders: orderCount.n })
      .from(users)
      .leftJoin(cardCount, eq(cardCount.owner, users.id))
      .leftJoin(orderCount, eq(orderCount.customer, users.id))
      .where(filter)
      .orderBy(desc(users.createdAt))
      .limit(50);
    return {
      items: rows.map(({ user, cards, orders: orderTotal }) => ({
        id: user.id,
        displayName: user.displayName,
        maskedPhone: user.phone ? maskDestination(user.phone) : null,
        maskedEmail: user.email ? maskDestination(user.email) : null,
        status: user.status,
        createdAt: user.createdAt.toISOString(),
        cardsCount: Number(cards ?? 0),
        ordersCount: Number(orderTotal ?? 0),
      })),
    };
  }

  async cards(ownerId: string | undefined): Promise<ListDto<AdminCardSummaryDto>> {
    return { items: await this.cardSummaries(ownerId ? eq(giftCards.ownerCustomerId, ownerId) : undefined, 50) };
  }

  /** Exact-code search. The code only ever exists in the request body; results are masked. */
  async searchCardByCode(actor: ActorContext, rawCode: string, meta: RequestMeta): Promise<ListDto<AdminCardSummaryDto>> {
    await this.limiter.hit({ key: `admin-search:${actor.actorId}`, limit: SEARCH_LIMIT_PER_WINDOW, windowSeconds: SEARCH_WINDOW_SECONDS });
    const normalized = normalizeCardCode(rawCode.replace(/^GIFTY[:-]?CARD[:-]?/i, ''));
    const items = isWellFormedCardCode(normalized)
      ? await this.cardSummaries(eq(giftCards.codeHash, hashCardCode(this.config.secrets.cardCodePepper, normalized)), 1)
      : [];
    await this.audit.record({
      action: 'admin.card.search',
      outcome: items.length > 0 ? 'success' : 'failure',
      actor,
      meta,
      targetType: items[0] ? 'gift_card' : undefined,
      targetId: items[0]?.id,
      metadata: { found: items.length > 0, wellFormed: isWellFormedCardCode(normalized) },
    });
    return { items };
  }

  private async cardSummaries(where: SQL | undefined, limit: number): Promise<AdminCardSummaryDto[]> {
    const rows = await this.database.db
      .select({ card: giftCards, merchant: merchants, owner: users, order: orders })
      .from(giftCards)
      .innerJoin(merchants, eq(merchants.id, giftCards.merchantId))
      .innerJoin(users, eq(users.id, giftCards.ownerCustomerId))
      .innerJoin(orders, eq(orders.id, giftCards.orderId))
      .where(where)
      .orderBy(desc(giftCards.issuedAt), desc(giftCards.id))
      .limit(limit);
    return rows.map(({ card, merchant, owner, order }) => ({
      ...toCardSummary(card, merchant),
      merchantId: card.merchantId,
      ownerId: owner.id,
      ownerMaskedName: maskPersonName(owner.displayName),
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentMethod: order.paymentMethod,
    }));
  }

  async cardDetail(actor: ActorContext, cardId: string, meta: RequestMeta): Promise<AdminCardDetailDto> {
    const db = this.database.db;
    const [card] = await this.cardSummaries(eq(giftCards.id, cardId), 1);
    if (!card) throw new ApiException(HttpStatus.NOT_FOUND, 'CARD_NOT_FOUND', 'Card not found');

    const [redeemRows, deductionRows, correctionRows, approvals] = await Promise.all([
      db
        .select({ code: partnerPaymentCodes, partner: partners, shop: partnerShops })
        .from(partnerPaymentCodes)
        .leftJoin(partners, eq(partners.id, partnerPaymentCodes.redeemedPartnerId))
        .leftJoin(partnerShops, eq(partnerShops.id, partnerPaymentCodes.redeemedShopId))
        .where(eq(partnerPaymentCodes.orderId, card.orderId))
        .limit(1),
      db
        .select({ deduction: cardDeductions, branch: merchantBranches, reversalId: cardBalanceCorrections.id })
        .from(cardDeductions)
        .innerJoin(merchantBranches, eq(merchantBranches.id, cardDeductions.branchId))
        .leftJoin(cardBalanceCorrections, eq(cardBalanceCorrections.cardDeductionId, cardDeductions.id))
        .where(eq(cardDeductions.giftCardId, cardId))
        .orderBy(desc(cardDeductions.spentAt)),
      db
        .select()
        .from(cardBalanceCorrections)
        .where(eq(cardBalanceCorrections.giftCardId, cardId))
        .orderBy(desc(cardBalanceCorrections.createdAt)),
      this.approvals.listForCards(db, actor, [cardId]),
    ]);

    const ledger = hasPermission(actor.role, 'admin:ledger:read')
      ? await db
          .select({ tx: ledgerTransactions, entry: ledgerEntries, account: ledgerAccounts })
          .from(ledgerTransactions)
          .innerJoin(ledgerEntries, eq(ledgerEntries.transactionId, ledgerTransactions.id))
          .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
          .where(and(eq(ledgerTransactions.referenceType, 'gift_card'), eq(ledgerTransactions.referenceId, cardId)))
          .orderBy(asc(ledgerTransactions.createdAt), asc(ledgerTransactions.id), asc(ledgerEntries.direction))
      : [];

    await this.audit.record({
      action: 'admin.card.view',
      outcome: 'success',
      actor,
      meta,
      targetType: 'gift_card',
      targetId: cardId,
    });

    const redeem = redeemRows[0];
    const voidedCodes = new Set(correctionRows.map((row) => row.partnerPaymentCodeId).filter(Boolean));
    return {
      card,
      redeem: redeem
        ? {
            paymentCodeId: redeem.code.id,
            code: redeem.code.code,
            status: redeem.code.status,
            amountMinor: redeem.code.amountMinor.toString(),
            partnerNameAr: redeem.partner?.displayNameAr ?? null,
            partnerNameEn: redeem.partner?.displayNameEn ?? null,
            shopNameAr: redeem.shop?.nameAr ?? null,
            shopNameEn: redeem.shop?.nameEn ?? null,
            redeemedAt: redeem.code.redeemedAt ? redeem.code.redeemedAt.toISOString() : null,
            voided: voidedCodes.has(redeem.code.id),
          }
        : null,
      deductions: deductionRows.map(({ deduction, branch, reversalId }) => ({
        deductionId: deduction.id,
        receiptNumber: deduction.receiptNumber,
        amountMinor: deduction.amountMinor.toString(),
        balanceAfterMinor: deduction.balanceAfterMinor.toString(),
        branchNameAr: branch.nameAr,
        branchNameEn: branch.nameEn,
        spentAt: deduction.spentAt.toISOString(),
        reversed: reversalId !== null,
      })),
      corrections: correctionRows.map((row) => ({
        id: row.id,
        kind: row.kind as AdminCardDetailDto['corrections'][number]['kind'],
        deltaMinor: row.deltaMinor.toString(),
        balanceAfterMinor: row.balanceAfterMinor.toString(),
        approvalRequestId: row.approvalRequestId,
        ledgerTransactionId: row.ledgerTransactionId,
        reason: row.reason,
        createdAt: row.createdAt.toISOString(),
      })),
      ledger: ledger.map(({ tx, entry, account }) => ({
        transactionId: tx.id,
        txType: tx.txType,
        accountCode: account.code,
        direction: entry.direction,
        amountMinor: entry.amountMinor.toString(),
        reversalOfTxId: tx.reversalOfTxId,
        createdAt: tx.createdAt.toISOString(),
      })),
      approvals,
    };
  }

  async orders(status: OrderStatus | undefined, customerId: string | undefined): Promise<ListDto<AdminOrderDto>> {
    const rows = await this.database.db
      .select({ order: orders, merchant: merchants, customer: users, cardId: giftCards.id })
      .from(orders)
      .innerJoin(merchants, eq(merchants.id, orders.merchantId))
      .innerJoin(users, eq(users.id, orders.customerId))
      .leftJoin(giftCards, eq(giftCards.orderId, orders.id))
      .where(
        and(status ? eq(orders.status, status) : undefined, customerId ? eq(orders.customerId, customerId) : undefined),
      )
      .orderBy(desc(orders.createdAt))
      .limit(50);
    return {
      items: rows.map(({ order, merchant, customer, cardId }) => ({
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        paymentMethod: order.paymentMethod,
        amountMinor: order.amountMinor.toString(),
        currencyCode: order.currencyCode,
        merchantNameAr: merchant.displayNameAr,
        merchantNameEn: merchant.displayNameEn,
        customerMaskedName: maskPersonName(customer.displayName),
        createdAt: order.createdAt.toISOString(),
        paidAt: order.paidAt ? order.paidAt.toISOString() : null,
        cardId: cardId ?? null,
      })),
    };
  }

  async auditLog(filter: { action?: string; targetId?: string; limit: number }): Promise<ListDto<AuditLogDto>> {
    const rows = await this.database.db
      .select()
      .from(auditLogs)
      .where(
        and(
          filter.action ? like(auditLogs.action, `${escapeLike(filter.action)}%`) : undefined,
          filter.targetId ? eq(auditLogs.targetId, filter.targetId) : undefined,
        ),
      )
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(filter.limit);
    return {
      items: rows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        action: row.action,
        outcome: row.outcome,
        actorRealm: row.actorRealm,
        actorRole: row.actorRole,
        actorId: row.actorId,
        targetType: row.targetType,
        targetId: row.targetId,
        ipAddress: row.ipAddress,
        correlationId: row.correlationId,
        metadata: (row.metadataJson ?? {}) as Record<string, unknown>,
      })),
    };
  }
}
