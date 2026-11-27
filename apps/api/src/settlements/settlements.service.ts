import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { hasPermission, type ActorContext } from '@gifty/config';
import type {
  ApproveSettlementBody,
  MarkSettlementSettledBody,
  PreviewSettlementQuery,
  ProposeSettlementBody,
  RejectSettlementBody,
  SettlementDetailDto,
  SettlementDto,
  SettlementItemDto,
  SettlementKind,
  SettlementListDto,
  SettlementPreviewDto,
  SettlementStatus,
} from '@gifty/contracts';
import {
  cardDeductions,
  enqueueOutboxEvent,
  ensureLedgerAccount,
  merchants,
  orders,
  partnerPaymentCodes,
  partners,
  postLedgerTransaction,
  runIdempotent,
  settlementItems,
  settlements,
  users,
  type DatabaseHandle,
  type DbExecutor,
} from '@gifty/db';
import { planSettlementAmounts, resolveReportPeriod, toCsv } from '@gifty/domain';
import { AuditService } from '../common/audit.service';
import { ApiException, errorBody, type ErrorBody } from '../common/errors';
import { unwrapIdempotent } from '../common/idempotent';
import { pgError } from '../common/pg-error';
import type { RequestMeta } from '../common/request-context';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { toPeriodDto } from '../reports/report-period';
import {
  LEDGER_TX_MERCHANT_SETTLEMENT_APPROVE,
  LEDGER_TX_MERCHANT_SETTLEMENT_PAY,
  LEDGER_TX_PARTNER_SETTLEMENT_APPROVE,
  LEDGER_TX_PARTNER_SETTLEMENT_RECEIVE,
  approvalLedgerLines,
  settleLedgerLines,
  toLinePreview,
  type SettlementLedgerLine,
} from './settlement-ledger';

/** Every item takes a per-item advisory lock inside the database triggers; keep batches small. */
export const MAX_SETTLEMENT_ITEMS = 1000;
const PROPOSE_ATTEMPTS = 3;

type SettlementRow = typeof settlements.$inferSelect;
type Outcome<T> = { status: number; body: T | ErrorBody };
type Action = 'propose' | 'approve' | 'reject' | 'cancel' | 'mark_settled';

interface Subject {
  readonly id: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly currencyCode: string;
  readonly commissionBps: number;
}

interface EligibleItem {
  readonly id: string;
  readonly amountMinor: bigint;
  readonly occurredAt: Date;
  readonly reference: string;
}

function isItemConflict(error: unknown): boolean {
  const pg = pgError(error);
  return pg.code === '23514' && /settlement_items|card_balance_corrections/.test(pg.message ?? '');
}

function ledgerInput(row: SettlementRow) {
  return {
    kind: row.kind as SettlementKind,
    subjectId: (row.partnerId ?? row.merchantId) as string,
    currencyCode: row.currencyCode,
    grossMinor: row.grossMinor,
    commissionMinor: row.commissionMinor,
    netMinor: row.netMinor,
  };
}

/**
 * Maker-checker settlement workflow. One admin proposes a closed period for one partner (cash
 * collected by Redeem) or merchant (card deductions); a different admin approves, which freezes the
 * exact items and posts the first ledger transaction; "mark settled" records the real cash movement
 * and posts the second. The requester can never approve or reject (service, CHECK constraints and
 * the status guard all enforce it). Every transition is idempotent and row-locked.
 */
@Injectable()
export class SettlementsService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ preview / propose

  async preview(actor: ActorContext, query: PreviewSettlementQuery): Promise<SettlementPreviewDto> {
    const period = this.period(query.from, query.to);
    const db = this.database.db;
    const subject = await this.loadSubject(db, query.kind, query.subjectId);
    const eligible = await this.eligibleSummary(db, query.kind, subject, period.start, period.end);
    const amounts = planSettlementAmounts(eligible.grossMinor, subject.commissionBps);
    const input = {
      kind: query.kind,
      subjectId: subject.id,
      currencyCode: subject.currencyCode,
      grossMinor: amounts.grossMinor,
      commissionMinor: amounts.commissionMinor,
      netMinor: amounts.netMinor,
    };
    const plannable = eligible.itemCount > 0 && amounts.netMinor > 0n;
    return {
      kind: query.kind,
      subject: { id: subject.id, nameAr: subject.nameAr, nameEn: subject.nameEn },
      currencyCode: subject.currencyCode,
      period: toPeriodDto(period),
      itemCount: eligible.itemCount,
      grossMinor: amounts.grossMinor.toString(),
      commissionBps: subject.commissionBps,
      commissionMinor: amounts.commissionMinor.toString(),
      netMinor: amounts.netMinor.toString(),
      alreadyInSettlementCount: eligible.alreadyInSettlementCount,
      maxItems: MAX_SETTLEMENT_ITEMS,
      approvalLedgerLines: plannable ? toLinePreview(approvalLedgerLines(input)) : [],
      settleLedgerLines: plannable ? toLinePreview(settleLedgerLines(input)) : [],
    };
  }

  async propose(
    actor: ActorContext,
    body: ProposeSettlementBody,
    key: string,
    meta: RequestMeta,
  ): Promise<SettlementDetailDto> {
    const period = this.period(body.from, body.to);

    for (let attempt = 1; ; attempt += 1) {
      try {
        const outcome = await runIdempotent<SettlementDetailDto | ErrorBody>(
          this.database.db,
          { actorRealm: 'company_admin', actorId: actor.actorId, endpoint: 'POST /admin/settlements', idempotencyKey: key },
          body,
          async (tx): Promise<Outcome<SettlementDetailDto>> => {
            const deny = (status: number, code: string, message: string) =>
              this.deny(tx, actor, meta, 'propose', body.subjectId, status, code, message);

            const subject = await this.loadSubject(tx, body.kind, body.subjectId);
            await tx.execute(
              sql`SELECT pg_advisory_xact_lock(hashtextextended(${`gifty_settlement_subject:${body.kind}:${subject.id}`}, 0))`,
            );

            const items = await this.eligibleItems(tx, body.kind, subject, period.start, period.end, MAX_SETTLEMENT_ITEMS + 1);
            if (items.length === 0) {
              return deny(422, 'NOTHING_TO_SETTLE', 'No unsettled items in this period');
            }
            if (items.length > MAX_SETTLEMENT_ITEMS) {
              return deny(
                422,
                'TOO_MANY_ITEMS',
                `A settlement holds at most ${MAX_SETTLEMENT_ITEMS} items; choose a shorter period`,
              );
            }
            const gross = items.reduce((sum, item) => sum + item.amountMinor, 0n);
            const amounts = planSettlementAmounts(gross, subject.commissionBps);
            if (amounts.netMinor <= 0n) {
              return deny(422, 'NET_AMOUNT_NOT_POSITIVE', 'The net amount after commission must be positive');
            }

            const [row] = await tx
              .insert(settlements)
              .values({
                kind: body.kind,
                partnerId: body.kind === 'partner_cash' ? subject.id : null,
                merchantId: body.kind === 'merchant_payout' ? subject.id : null,
                currencyCode: subject.currencyCode,
                periodStart: period.start,
                periodEnd: period.end,
                itemCount: items.length,
                grossMinor: amounts.grossMinor,
                commissionBps: amounts.commissionBps,
                commissionMinor: amounts.commissionMinor,
                netMinor: amounts.netMinor,
                reason: body.reason,
                requestedByAdminId: actor.actorId,
              })
              .returning();
            if (!row) throw new Error('Failed to insert settlement');

            await tx.insert(settlementItems).values(
              items.map((item) => ({
                settlementId: row.id,
                partnerPaymentCodeId: body.kind === 'partner_cash' ? item.id : null,
                cardDeductionId: body.kind === 'merchant_payout' ? item.id : null,
                amountMinor: item.amountMinor,
              })),
            );

            await this.audit.record(
              {
                action: 'admin.settlement.propose',
                outcome: 'success',
                actor,
                meta,
                targetType: 'settlement',
                targetId: row.id,
                metadata: {
                  settlementNumber: row.settlementNumber,
                  kind: row.kind,
                  subjectId: subject.id,
                  currencyCode: row.currencyCode,
                  periodStart: row.periodStart.toISOString(),
                  periodEnd: row.periodEnd.toISOString(),
                  itemCount: row.itemCount,
                  grossMinor: row.grossMinor.toString(),
                  commissionMinor: row.commissionMinor.toString(),
                  netMinor: row.netMinor.toString(),
                  reason: body.reason,
                },
              },
              tx,
            );
            return { status: 201, body: await this.loadDetail(tx, row.id, actor) };
          },
        );
        return unwrapIdempotent(outcome);
      } catch (error) {
        if (isItemConflict(error) && attempt < PROPOSE_ATTEMPTS) continue;
        if (isItemConflict(error)) {
          throw new ApiException(HttpStatus.CONFLICT, 'SETTLEMENT_ITEM_CONFLICT', 'Items changed while proposing; try again');
        }
        throw error;
      }
    }
  }

  // ------------------------------------------------------------------ decisions

  async approve(
    actor: ActorContext,
    settlementId: string,
    body: ApproveSettlementBody,
    key: string,
    meta: RequestMeta,
  ): Promise<SettlementDetailDto> {
    const outcome = await runIdempotent<SettlementDetailDto | ErrorBody>(
      this.database.db,
      {
        actorRealm: 'company_admin',
        actorId: actor.actorId,
        endpoint: 'POST /admin/settlements/:id/approve',
        idempotencyKey: key,
      },
      { settlementId, note: body.note ?? null },
      async (tx): Promise<Outcome<SettlementDetailDto>> => {
        const deny = (status: number, code: string, message: string) =>
          this.deny(tx, actor, meta, 'approve', settlementId, status, code, message);

        const row = await this.lock(tx, settlementId);
        if (!row) return deny(404, 'SETTLEMENT_NOT_FOUND', 'Settlement not found');
        if (row.status !== 'proposed') return deny(409, 'SETTLEMENT_NOT_PROPOSED', `This settlement is already ${row.status}`);
        if (row.requestedByAdminId === actor.actorId) {
          return deny(403, 'SELF_APPROVAL_FORBIDDEN', 'A different admin must approve this settlement');
        }

        const [live] = await tx
          .select({
            count: sql<number>`count(*)::int`,
            total: sql<string>`COALESCE(sum(${settlementItems.amountMinor}), 0)::text`,
          })
          .from(settlementItems)
          .where(and(eq(settlementItems.settlementId, row.id), eq(settlementItems.active, true)));
        if (!live || live.count !== row.itemCount || BigInt(live.total) !== row.grossMinor) {
          return deny(409, 'SETTLEMENT_ITEMS_CHANGED', 'The settlement items no longer match; reject it and propose again');
        }

        const transactionId = await this.post(
          tx,
          actor,
          row,
          row.kind === 'partner_cash' ? LEDGER_TX_PARTNER_SETTLEMENT_APPROVE : LEDGER_TX_MERCHANT_SETTLEMENT_APPROVE,
          `Approved settlement ${row.settlementNumber}`,
          approvalLedgerLines(ledgerInput(row)),
        );
        const now = new Date();
        await tx
          .update(settlements)
          .set({
            status: 'approved',
            approvedByAdminId: actor.actorId,
            decidedByAdminId: actor.actorId,
            decidedAt: now,
            decisionReason: body.note ?? null,
            approvalLedgerTxId: transactionId,
            updatedAt: now,
          })
          .where(eq(settlements.id, row.id));

        await this.audit.record(
          {
            action: 'admin.settlement.approve',
            outcome: 'success',
            actor,
            meta,
            targetType: 'settlement',
            targetId: row.id,
            metadata: {
              settlementNumber: row.settlementNumber,
              kind: row.kind,
              requestedBy: row.requestedByAdminId,
              ledgerTransactionId: transactionId,
              grossMinor: row.grossMinor.toString(),
              commissionMinor: row.commissionMinor.toString(),
              netMinor: row.netMinor.toString(),
              currencyCode: row.currencyCode,
              note: body.note ?? null,
            },
          },
          tx,
        );
        await enqueueOutboxEvent(tx, {
          aggregateType: 'settlement',
          aggregateId: row.id,
          eventType: 'SETTLEMENT_APPROVED',
          correlationId: meta.correlationId,
          payload: { settlementId: row.id, kind: row.kind, netMinor: row.netMinor.toString(), currencyCode: row.currencyCode },
        });
        return { status: 200, body: await this.loadDetail(tx, row.id, actor) };
      },
    );
    return unwrapIdempotent(outcome);
  }

  async markSettled(
    actor: ActorContext,
    settlementId: string,
    body: MarkSettlementSettledBody,
    key: string,
    meta: RequestMeta,
  ): Promise<SettlementDetailDto> {
    const outcome = await runIdempotent<SettlementDetailDto | ErrorBody>(
      this.database.db,
      {
        actorRealm: 'company_admin',
        actorId: actor.actorId,
        endpoint: 'POST /admin/settlements/:id/mark-settled',
        idempotencyKey: key,
      },
      { settlementId, paymentReference: body.paymentReference },
      async (tx): Promise<Outcome<SettlementDetailDto>> => {
        const deny = (status: number, code: string, message: string) =>
          this.deny(tx, actor, meta, 'mark_settled', settlementId, status, code, message);

        const row = await this.lock(tx, settlementId);
        if (!row) return deny(404, 'SETTLEMENT_NOT_FOUND', 'Settlement not found');
        if (row.status !== 'approved') {
          return deny(409, 'SETTLEMENT_NOT_APPROVED', `Only an approved settlement can be marked settled (this one is ${row.status})`);
        }

        const transactionId = await this.post(
          tx,
          actor,
          row,
          row.kind === 'partner_cash' ? LEDGER_TX_PARTNER_SETTLEMENT_RECEIVE : LEDGER_TX_MERCHANT_SETTLEMENT_PAY,
          `Settled ${row.settlementNumber} (${body.paymentReference})`,
          settleLedgerLines(ledgerInput(row)),
        );
        const now = new Date();
        await tx
          .update(settlements)
          .set({
            status: 'settled',
            settledByAdminId: actor.actorId,
            settledAt: now,
            paymentReference: body.paymentReference,
            settlementLedgerTxId: transactionId,
            updatedAt: now,
          })
          .where(eq(settlements.id, row.id));

        await this.audit.record(
          {
            action: 'admin.settlement.mark_settled',
            outcome: 'success',
            actor,
            meta,
            targetType: 'settlement',
            targetId: row.id,
            metadata: {
              settlementNumber: row.settlementNumber,
              kind: row.kind,
              ledgerTransactionId: transactionId,
              netMinor: row.netMinor.toString(),
              currencyCode: row.currencyCode,
              paymentReference: body.paymentReference,
            },
          },
          tx,
        );
        await enqueueOutboxEvent(tx, {
          aggregateType: 'settlement',
          aggregateId: row.id,
          eventType: 'SETTLEMENT_SETTLED',
          correlationId: meta.correlationId,
          payload: { settlementId: row.id, kind: row.kind, netMinor: row.netMinor.toString(), currencyCode: row.currencyCode },
        });
        return { status: 200, body: await this.loadDetail(tx, row.id, actor) };
      },
    );
    return unwrapIdempotent(outcome);
  }

  reject(actor: ActorContext, settlementId: string, body: RejectSettlementBody, meta: RequestMeta) {
    return this.release(actor, settlementId, meta, 'rejected', body.reason);
  }

  cancel(actor: ActorContext, settlementId: string, meta: RequestMeta) {
    return this.release(actor, settlementId, meta, 'cancelled', null);
  }

  private async release(
    actor: ActorContext,
    settlementId: string,
    meta: RequestMeta,
    status: 'rejected' | 'cancelled',
    reason: string | null,
  ): Promise<SettlementDetailDto> {
    const action: Action = status === 'rejected' ? 'reject' : 'cancel';
    const result = await this.database.db.transaction(async (tx): Promise<Outcome<SettlementDetailDto>> => {
      const deny = (code: number, errorCode: string, message: string) =>
        this.deny(tx, actor, meta, action, settlementId, code, errorCode, message);

      const row = await this.lock(tx, settlementId);
      if (!row) return deny(404, 'SETTLEMENT_NOT_FOUND', 'Settlement not found');
      if (row.status !== 'proposed') return deny(409, 'SETTLEMENT_NOT_PROPOSED', `This settlement is already ${row.status}`);
      const isRequester = row.requestedByAdminId === actor.actorId;
      if (status === 'rejected' && isRequester) {
        return deny(403, 'SELF_DECISION_FORBIDDEN', 'A different admin must reject this settlement; cancel it instead');
      }
      if (status === 'cancelled' && !isRequester) {
        return deny(403, 'NOT_REQUESTER', 'Only the requester can cancel this settlement');
      }

      const now = new Date();
      await tx
        .update(settlements)
        .set({ status, decidedByAdminId: actor.actorId, decidedAt: now, decisionReason: reason, updatedAt: now })
        .where(eq(settlements.id, row.id));
      await tx
        .update(settlementItems)
        .set({ active: false, releasedAt: now })
        .where(and(eq(settlementItems.settlementId, row.id), eq(settlementItems.active, true)));

      await this.audit.record(
        {
          action: `admin.settlement.${action}`,
          outcome: 'success',
          actor,
          meta,
          targetType: 'settlement',
          targetId: row.id,
          metadata: { settlementNumber: row.settlementNumber, requestedBy: row.requestedByAdminId, reason },
        },
        tx,
      );
      return { status: 200, body: await this.loadDetail(tx, row.id, actor) };
    });
    if (result.status >= 400) {
      const error = result.body as ErrorBody;
      throw new ApiException(result.status, error.code, error.message);
    }
    return result.body as SettlementDetailDto;
  }

  // ------------------------------------------------------------------ reads

  async list(
    actor: ActorContext,
    filters: { status?: SettlementStatus; kind?: SettlementKind; subjectId?: string },
  ): Promise<SettlementListDto> {
    const where: SQL[] = [];
    if (filters.status) where.push(eq(settlements.status, filters.status));
    if (filters.kind) where.push(eq(settlements.kind, filters.kind));
    if (filters.subjectId) {
      where.push(sql`(${settlements.partnerId} = ${filters.subjectId} OR ${settlements.merchantId} = ${filters.subjectId})`);
    }
    return { items: await this.query(this.database.db, where.length ? and(...where) : undefined, actor, 200) };
  }

  async get(actor: ActorContext, settlementId: string): Promise<SettlementDetailDto> {
    const dto = await this.loadDetailOrNull(this.database.db, settlementId, actor);
    if (!dto) throw new ApiException(HttpStatus.NOT_FOUND, 'SETTLEMENT_NOT_FOUND', 'Settlement not found');
    return dto;
  }

  async itemsCsv(actor: ActorContext, settlementId: string, meta: RequestMeta): Promise<{ filename: string; csv: string }> {
    const detail = await this.get(actor, settlementId);
    await this.audit.record({
      action: 'admin.settlement.export',
      outcome: 'success',
      actor,
      meta,
      targetType: 'settlement',
      targetId: settlementId,
      metadata: { settlementNumber: detail.settlementNumber, rows: detail.items.length },
    });
    const csv = toCsv(
      ['settlement_number', 'status', 'reference', 'occurred_at', 'amount_minor', 'currency', 'in_settlement'],
      detail.items.map((item) => [
        detail.settlementNumber,
        detail.status,
        item.reference,
        item.occurredAt,
        BigInt(item.amountMinor),
        detail.currencyCode,
        item.active ? 'yes' : 'released',
      ]),
    );
    return { filename: `${detail.settlementNumber}-items.csv`, csv };
  }

  // ------------------------------------------------------------------ internals

  private period(from: string, to: string) {
    const result = resolveReportPeriod({ from, to });
    if (!result.ok) {
      throw new ApiException(HttpStatus.BAD_REQUEST, result.code, 'Invalid settlement period');
    }
    return result.period;
  }

  private async lock(tx: DbExecutor, settlementId: string): Promise<SettlementRow | undefined> {
    const [row] = await tx.select().from(settlements).where(eq(settlements.id, settlementId)).limit(1).for('update');
    return row;
  }

  private async deny(
    tx: DbExecutor,
    actor: ActorContext,
    meta: RequestMeta,
    action: Action,
    targetId: string,
    status: number,
    code: string,
    message: string,
  ): Promise<{ status: number; body: ErrorBody }> {
    await this.audit.record(
      {
        action: `admin.settlement.${action}`,
        outcome: 'denied',
        actor,
        meta,
        targetType: 'settlement',
        targetId,
        metadata: { reason: code },
      },
      tx,
    );
    return { status, body: errorBody(status, code, message) };
  }

  private async post(
    tx: DbExecutor,
    actor: ActorContext,
    row: SettlementRow,
    txType: string,
    description: string,
    lines: readonly SettlementLedgerLine[],
  ): Promise<string> {
    const resolved = [];
    for (const line of lines) {
      resolved.push({
        accountId: await ensureLedgerAccount(tx, line.account),
        direction: line.direction,
        amountMinor: line.amountMinor,
        currencyCode: row.currencyCode,
      });
    }
    const { transactionId } = await postLedgerTransaction(tx, {
      txType,
      referenceType: 'settlement',
      referenceId: row.id,
      currencyCode: row.currencyCode,
      description,
      createdByActorId: actor.actorId,
      createdByRealm: 'company_admin',
      lines: resolved,
    });
    return transactionId;
  }

  private async loadSubject(ex: DbExecutor, kind: SettlementKind, id: string): Promise<Subject> {
    if (kind === 'partner_cash') {
      const [partner] = await ex.select().from(partners).where(eq(partners.id, id)).limit(1);
      if (!partner) throw new ApiException(HttpStatus.NOT_FOUND, 'PARTNER_NOT_FOUND', 'Partner not found');
      return {
        id: partner.id,
        nameAr: partner.displayNameAr,
        nameEn: partner.displayNameEn,
        currencyCode: partner.currencyCode,
        commissionBps: partner.commissionBps,
      };
    }
    const [merchant] = await ex.select().from(merchants).where(eq(merchants.id, id)).limit(1);
    if (!merchant) throw new ApiException(HttpStatus.NOT_FOUND, 'MERCHANT_NOT_FOUND', 'Merchant not found');
    return {
      id: merchant.id,
      nameAr: merchant.displayNameAr,
      nameEn: merchant.displayNameEn,
      currencyCode: merchant.currencyCode,
      commissionBps: merchant.commissionBps,
    };
  }

  /** Items of the period that are standing (not voided/reversed) and not in any live settlement. */
  private eligiblePredicate(kind: SettlementKind, subject: Subject, start: Date, end: Date): SQL {
    return kind === 'partner_cash'
      ? sql`c.redeemed_partner_id = ${subject.id}::uuid AND c.status::text = 'paid'
          AND c.currency_code = ${subject.currencyCode}
          AND c.redeemed_at >= ${start.toISOString()}::timestamptz AND c.redeemed_at < ${end.toISOString()}::timestamptz
          AND NOT EXISTS (SELECT 1 FROM card_balance_corrections k WHERE k.partner_payment_code_id = c.id)`
      : sql`c.merchant_id = ${subject.id}::uuid AND c.currency_code = ${subject.currencyCode}
          AND c.spent_at >= ${start.toISOString()}::timestamptz AND c.spent_at < ${end.toISOString()}::timestamptz
          AND NOT EXISTS (SELECT 1 FROM card_balance_corrections k WHERE k.card_deduction_id = c.id)`;
  }

  private activeItemExists(kind: SettlementKind): SQL {
    return kind === 'partner_cash'
      ? sql`EXISTS (SELECT 1 FROM settlement_items i WHERE i.partner_payment_code_id = c.id AND i.active)`
      : sql`EXISTS (SELECT 1 FROM settlement_items i WHERE i.card_deduction_id = c.id AND i.active)`;
  }

  private fromClause(kind: SettlementKind): SQL {
    return kind === 'partner_cash' ? sql`partner_payment_codes c` : sql`card_deductions c`;
  }

  private async eligibleSummary(ex: DbExecutor, kind: SettlementKind, subject: Subject, start: Date, end: Date) {
    const result = await ex.execute<{ free_count: number; free_total: string; taken_count: number }>(sql`
      SELECT count(*) FILTER (WHERE NOT ${this.activeItemExists(kind)})::int AS free_count,
             COALESCE(sum(c.amount_minor) FILTER (WHERE NOT ${this.activeItemExists(kind)}), 0)::text AS free_total,
             count(*) FILTER (WHERE ${this.activeItemExists(kind)})::int AS taken_count
      FROM ${this.fromClause(kind)}
      WHERE ${this.eligiblePredicate(kind, subject, start, end)}`);
    const row = result.rows[0];
    return {
      itemCount: row?.free_count ?? 0,
      grossMinor: BigInt(row?.free_total ?? '0'),
      alreadyInSettlementCount: row?.taken_count ?? 0,
    };
  }

  private async eligibleItems(
    ex: DbExecutor,
    kind: SettlementKind,
    subject: Subject,
    start: Date,
    end: Date,
    limit: number,
  ): Promise<EligibleItem[]> {
    const result =
      kind === 'partner_cash'
        ? await ex.execute<{ id: string; amount_minor: string; at: Date; reference: string }>(sql`
            SELECT c.id, c.amount_minor::text, c.redeemed_at AS at, o.order_number AS reference
            FROM partner_payment_codes c JOIN orders o ON o.id = c.order_id
            WHERE ${this.eligiblePredicate(kind, subject, start, end)} AND NOT ${this.activeItemExists(kind)}
            ORDER BY c.redeemed_at, c.id LIMIT ${limit}`)
        : await ex.execute<{ id: string; amount_minor: string; at: Date; reference: string }>(sql`
            SELECT c.id, c.amount_minor::text, c.spent_at AS at, c.receipt_number AS reference
            FROM card_deductions c
            WHERE ${this.eligiblePredicate(kind, subject, start, end)} AND NOT ${this.activeItemExists(kind)}
            ORDER BY c.spent_at, c.id LIMIT ${limit}`);
    return result.rows.map((row) => ({
      id: row.id,
      amountMinor: BigInt(row.amount_minor),
      occurredAt: new Date(row.at),
      reference: row.reference,
    }));
  }

  private async loadDetail(ex: DbExecutor, id: string, viewer: ActorContext): Promise<SettlementDetailDto> {
    const dto = await this.loadDetailOrNull(ex, id, viewer);
    if (!dto) throw new Error(`Settlement ${id} disappeared`);
    return dto;
  }

  private async loadDetailOrNull(ex: DbExecutor, id: string, viewer: ActorContext): Promise<SettlementDetailDto | null> {
    const [dto] = await this.query(ex, eq(settlements.id, id), viewer, 1);
    if (!dto) return null;
    const partnerItems = await ex
      .select({
        itemId: settlementItems.id,
        amountMinor: settlementItems.amountMinor,
        active: settlementItems.active,
        reference: orders.orderNumber,
        occurredAt: partnerPaymentCodes.redeemedAt,
      })
      .from(settlementItems)
      .innerJoin(partnerPaymentCodes, eq(partnerPaymentCodes.id, settlementItems.partnerPaymentCodeId))
      .innerJoin(orders, eq(orders.id, partnerPaymentCodes.orderId))
      .where(eq(settlementItems.settlementId, id));
    const deductionItems = await ex
      .select({
        itemId: settlementItems.id,
        amountMinor: settlementItems.amountMinor,
        active: settlementItems.active,
        reference: cardDeductions.receiptNumber,
        occurredAt: cardDeductions.spentAt,
      })
      .from(settlementItems)
      .innerJoin(cardDeductions, eq(cardDeductions.id, settlementItems.cardDeductionId))
      .where(eq(settlementItems.settlementId, id));
    const items: SettlementItemDto[] = [...partnerItems, ...deductionItems]
      .map((item) => ({
        itemId: item.itemId,
        reference: item.reference,
        occurredAt: (item.occurredAt ?? new Date(0)).toISOString(),
        amountMinor: item.amountMinor.toString(),
        active: item.active,
      }))
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.reference.localeCompare(b.reference));
    return { ...dto, items };
  }

  private async query(ex: DbExecutor, where: SQL | undefined, viewer: ActorContext, limit: number): Promise<SettlementDto[]> {
    const requester = alias(users, 'requester');
    const decider = alias(users, 'decider');
    const settler = alias(users, 'settler');
    const rows = await ex
      .select({ row: settlements, requester, decider, settler, partner: partners, merchant: merchants })
      .from(settlements)
      .innerJoin(requester, eq(requester.id, settlements.requestedByAdminId))
      .leftJoin(decider, eq(decider.id, settlements.decidedByAdminId))
      .leftJoin(settler, eq(settler.id, settlements.settledByAdminId))
      .leftJoin(partners, eq(partners.id, settlements.partnerId))
      .leftJoin(merchants, eq(merchants.id, settlements.merchantId))
      .where(where)
      .orderBy(desc(settlements.createdAt), asc(settlements.id))
      .limit(limit);
    return rows.map(({ row, requester: req, decider: dec, settler: set, partner, merchant }) => {
      const subject = partner ?? merchant;
      const input = ledgerInput(row);
      const open = row.status === 'proposed';
      const actorOf = (user: typeof users.$inferSelect | null) =>
        user ? { id: user.id, displayName: user.displayName, email: user.email } : null;
      return {
        id: row.id,
        settlementNumber: row.settlementNumber,
        kind: row.kind,
        status: row.status,
        subject: {
          id: (row.partnerId ?? row.merchantId) as string,
          nameAr: subject?.displayNameAr ?? '',
          nameEn: subject?.displayNameEn ?? '',
        },
        currencyCode: row.currencyCode,
        periodStart: row.periodStart.toISOString(),
        periodEnd: row.periodEnd.toISOString(),
        itemCount: row.itemCount,
        grossMinor: row.grossMinor.toString(),
        commissionBps: row.commissionBps,
        commissionMinor: row.commissionMinor.toString(),
        netMinor: row.netMinor.toString(),
        reason: row.reason,
        requestedBy: actorOf(req) as NonNullable<ReturnType<typeof actorOf>>,
        requestedAt: row.createdAt.toISOString(),
        decidedBy: actorOf(dec),
        decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
        decisionReason: row.decisionReason,
        approvalLedgerTxId: row.approvalLedgerTxId,
        settledBy: actorOf(set),
        settledAt: row.settledAt ? row.settledAt.toISOString() : null,
        paymentReference: row.paymentReference,
        settlementLedgerTxId: row.settlementLedgerTxId,
        approvalLedgerLines: toLinePreview(approvalLedgerLines(input)),
        settleLedgerLines: toLinePreview(settleLedgerLines(input)),
        viewerCanDecide:
          open && row.requestedByAdminId !== viewer.actorId && hasPermission(viewer.role, 'admin:settlements:decide'),
        viewerCanCancel:
          open && row.requestedByAdminId === viewer.actorId && hasPermission(viewer.role, 'admin:settlements:request'),
        viewerCanMarkSettled: row.status === 'approved' && hasPermission(viewer.role, 'admin:settlements:manage'),
      };
    });
  }
}
