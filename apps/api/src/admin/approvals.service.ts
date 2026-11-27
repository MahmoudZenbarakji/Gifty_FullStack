import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { hasPermission, type ActorContext } from '@gifty/config';
import type {
  ApprovalDto,
  ApprovalListDto,
  ApprovalStatus,
  ApproveApprovalBody,
  CreateApprovalBody,
  RejectApprovalBody,
} from '@gifty/contracts';
import {
  approvalRequests,
  cardBalanceCorrections,
  enqueueOutboxEvent,
  ensureLedgerAccount,
  giftCards,
  orders,
  partnerPaymentCodes,
  postLedgerTransaction,
  runIdempotent,
  users,
  type DatabaseHandle,
  type DbExecutor,
} from '@gifty/db';
import { AuditService } from '../common/audit.service';
import { ApiException, errorBody, type ErrorBody } from '../common/errors';
import { unwrapIdempotent } from '../common/idempotent';
import type { RequestMeta } from '../common/request-context';
import { DATABASE_TOKEN } from '../infra/infra.module';
import {
  CardCorrectionsService,
  type CorrectionPayload,
  type CorrectionPreview,
  type CorrectionSnapshot,
} from './card-corrections.service';

type ApprovalRow = typeof approvalRequests.$inferSelect;
type Outcome<T> = { status: number; body: T | ErrorBody };

const PENDING_TARGET_INDEX = 'uq_approval_requests_pending_target';

/** Every correction payload names the affected card, whatever the request targets. */
const payloadCardId = sql<string>`(${approvalRequests.payloadJson} ->> 'cardId')`;

function pgError(error: unknown): { code?: string; constraint?: string } {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return { code: candidate.code, constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined };
    }
    current = candidate.cause;
  }
  return {};
}

/**
 * Maker-checker engine for card corrections. A request stores the reason, the requester and a
 * before/after preview; a *different* company admin approves (posting the compensating ledger
 * entry, the correction row, the card update, the audit rows and the outbox event in one
 * transaction) or rejects it; only the requester may cancel. The requester can never decide:
 * the service refuses it and PostgreSQL CHECK constraints refuse it again.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    private readonly corrections: CardCorrectionsService,
    private readonly audit: AuditService,
  ) {}

  async create(actor: ActorContext, body: CreateApprovalBody, key: string, meta: RequestMeta): Promise<ApprovalDto> {
    let outcome;
    try {
      outcome = await runIdempotent<ApprovalDto | ErrorBody>(
        this.database.db,
        { actorRealm: 'company_admin', actorId: actor.actorId, endpoint: 'POST /admin/approvals', idempotencyKey: key },
        body,
        async (tx): Promise<Outcome<ApprovalDto>> => {
          const resolved = await this.corrections.resolve(tx, body, false);
          if (!resolved.ok) {
            await this.audit.record(
              {
                action: 'admin.approval.request',
                outcome: 'denied',
                actor,
                meta,
                targetType: body.type,
                metadata: { reason: resolved.code, type: body.type },
              },
              tx,
            );
            return { status: resolved.status, body: errorBody(resolved.status, resolved.code, resolved.message) };
          }

          const [open] = await tx
            .select({ id: approvalRequests.id })
            .from(approvalRequests)
            .where(
              and(
                eq(approvalRequests.status, 'pending'),
                eq(approvalRequests.actionType, body.type),
                eq(approvalRequests.targetType, resolved.targetType),
                eq(approvalRequests.targetId, resolved.targetId),
              ),
            )
            .limit(1);
          if (open) {
            await this.audit.record(
              {
                action: 'admin.approval.request',
                outcome: 'denied',
                actor,
                meta,
                targetType: 'approval_request',
                targetId: open.id,
                metadata: { reason: 'DUPLICATE_PENDING_REQUEST', type: body.type },
              },
              tx,
            );
            return {
              status: 409,
              body: errorBody(409, 'DUPLICATE_PENDING_REQUEST', 'A pending request already exists for this target'),
            };
          }

          const [row] = await tx
            .insert(approvalRequests)
            .values({
              actionType: body.type,
              targetType: resolved.targetType,
              targetId: resolved.targetId,
              payloadJson: resolved.payload,
              beforeSnapshotJson: this.corrections.snapshot(resolved.card),
              afterPreviewJson: this.corrections.preview(resolved),
              reason: body.reason,
              requestedByAdminId: actor.actorId,
            })
            .returning();
          if (!row) throw new Error('Failed to insert approval request');

          await this.audit.record(
            {
              action: 'admin.approval.request',
              outcome: 'success',
              actor,
              meta,
              targetType: 'approval_request',
              targetId: row.id,
              metadata: {
                type: body.type,
                cardId: resolved.card.id,
                targetType: resolved.targetType,
                targetId: resolved.targetId,
                amountMinor: resolved.payload.amountMinor,
                direction: resolved.payload.direction,
                currencyCode: resolved.payload.currencyCode,
                balanceBeforeMinor: resolved.plan.balanceBeforeMinor.toString(),
                balanceAfterMinor: resolved.plan.balanceAfterMinor.toString(),
                reason: body.reason,
              },
            },
            tx,
          );
          return { status: 201, body: await this.loadOne(tx, row.id, actor) };
        },
      );
    } catch (error) {
      const pg = pgError(error);
      if (pg.code === '23505' && pg.constraint === PENDING_TARGET_INDEX) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'DUPLICATE_PENDING_REQUEST',
          'A pending request already exists for this target',
        );
      }
      throw error;
    }
    return unwrapIdempotent(outcome);
  }

  async approve(
    actor: ActorContext,
    approvalId: string,
    body: ApproveApprovalBody,
    key: string,
    meta: RequestMeta,
  ): Promise<ApprovalDto> {
    const outcome = await runIdempotent<ApprovalDto | ErrorBody>(
      this.database.db,
      {
        actorRealm: 'company_admin',
        actorId: actor.actorId,
        endpoint: 'POST /admin/approvals/:id/approve',
        idempotencyKey: key,
      },
      { approvalId, note: body.note ?? null },
      async (tx): Promise<Outcome<ApprovalDto>> => {
        const deny = async (status: number, code: string, message: string): Promise<Outcome<ApprovalDto>> => {
          await this.audit.record(
            {
              action: 'admin.approval.approve',
              outcome: 'denied',
              actor,
              meta,
              targetType: 'approval_request',
              targetId: approvalId,
              metadata: { reason: code },
            },
            tx,
          );
          return { status, body: errorBody(status, code, message) };
        };

        // Lock order is always approval -> card, so concurrent decisions serialize without deadlocks.
        const [approval] = await tx
          .select()
          .from(approvalRequests)
          .where(eq(approvalRequests.id, approvalId))
          .limit(1)
          .for('update');
        if (!approval) return deny(404, 'APPROVAL_NOT_FOUND', 'Approval request not found');
        if (approval.status !== 'pending') {
          return deny(409, 'APPROVAL_NOT_PENDING', `This request is already ${approval.status}`);
        }
        if (approval.requestedByAdminId === actor.actorId) {
          return deny(403, 'SELF_APPROVAL_FORBIDDEN', 'A different admin must approve this request');
        }

        const payload = approval.payloadJson as CorrectionPayload;
        const before = approval.beforeSnapshotJson as CorrectionSnapshot;
        const preview = approval.afterPreviewJson as CorrectionPreview;
        const resolved = await this.corrections.resolve(tx, payload, true);
        if (!resolved.ok) return deny(resolved.status, resolved.code, resolved.message);

        // The approver must execute exactly what was previewed; if the card moved meanwhile the
        // request has to be rejected and raised again against the new balance.
        if (
          resolved.card.balanceMinor.toString() !== before.balanceMinor ||
          resolved.card.status !== before.status ||
          resolved.plan.deltaMinor.toString() !== preview.deltaMinor
        ) {
          return deny(
            409,
            'STALE_APPROVAL_REQUEST',
            'The card changed since this request was raised; reject it and raise a new one',
          );
        }

        const { card, plan } = resolved;
        const lines = [];
        for (const line of resolved.lines) {
          lines.push({
            accountId: await ensureLedgerAccount(tx, line.account),
            direction: line.direction,
            amountMinor: line.amountMinor,
            currencyCode: card.currencyCode,
          });
        }
        const { transactionId } = await postLedgerTransaction(tx, {
          txType: resolved.txType,
          referenceType: 'gift_card',
          referenceId: card.id,
          currencyCode: card.currencyCode,
          description: `Approved ${approval.actionType} (approval ${approval.id})`,
          reversalOfTxId: resolved.reversalOfTxId,
          createdByActorId: actor.actorId,
          createdByRealm: 'company_admin',
          lines,
        });

        const now = new Date();
        await tx
          .update(giftCards)
          .set({ balanceMinor: plan.balanceAfterMinor, status: plan.statusAfter, updatedAt: now })
          .where(eq(giftCards.id, card.id));

        const [correction] = await tx
          .insert(cardBalanceCorrections)
          .values({
            approvalRequestId: approval.id,
            kind: approval.actionType,
            giftCardId: card.id,
            merchantId: card.merchantId,
            deltaMinor: plan.deltaMinor,
            balanceBeforeMinor: plan.balanceBeforeMinor,
            balanceAfterMinor: plan.balanceAfterMinor,
            currencyCode: card.currencyCode,
            cardDeductionId: payload.deductionId ?? null,
            partnerPaymentCodeId: payload.paymentCodeId ?? null,
            ledgerTransactionId: transactionId,
            requestedByAdminId: approval.requestedByAdminId,
            approvedByAdminId: actor.actorId,
            reason: approval.reason,
          })
          .returning({ id: cardBalanceCorrections.id });
        if (!correction) throw new Error('Failed to insert card correction');

        if (payload.paymentCodeId) {
          const [voidedCode] = await tx
            .update(partnerPaymentCodes)
            .set({ status: 'voided', updatedAt: now })
            .where(and(eq(partnerPaymentCodes.id, payload.paymentCodeId), eq(partnerPaymentCodes.status, 'paid')))
            .returning({ orderId: partnerPaymentCodes.orderId });
          if (!voidedCode) throw new Error('Voided Redeem payment code was not in the paid state');
          await tx
            .update(orders)
            .set({ status: 'voided', updatedAt: now })
            .where(and(eq(orders.id, voidedCode.orderId), eq(orders.status, 'paid')));
        }

        await tx
          .update(approvalRequests)
          .set({
            status: 'approved',
            approvedByAdminId: actor.actorId,
            decidedByAdminId: actor.actorId,
            decidedAt: now,
            decisionReason: body.note ?? null,
            executedLedgerTxId: transactionId,
            updatedAt: now,
          })
          .where(eq(approvalRequests.id, approval.id));

        await this.audit.record(
          {
            action: 'admin.approval.approve',
            outcome: 'success',
            actor,
            meta,
            targetType: 'approval_request',
            targetId: approval.id,
            metadata: {
              type: approval.actionType,
              cardId: card.id,
              requestedBy: approval.requestedByAdminId,
              correctionId: correction.id,
              ledgerTransactionId: transactionId,
              reversalOfTxId: resolved.reversalOfTxId ?? null,
              deltaMinor: plan.deltaMinor.toString(),
              balanceBeforeMinor: plan.balanceBeforeMinor.toString(),
              balanceAfterMinor: plan.balanceAfterMinor.toString(),
              statusAfter: plan.statusAfter,
              currencyCode: card.currencyCode,
            },
          },
          tx,
        );
        await enqueueOutboxEvent(tx, {
          aggregateType: 'gift_card',
          aggregateId: card.id,
          eventType: 'CARD_BALANCE_CORRECTED',
          correlationId: meta.correlationId,
          payload: {
            cardId: card.id,
            customerId: card.ownerCustomerId,
            correctionId: correction.id,
            kind: approval.actionType,
            deltaMinor: plan.deltaMinor.toString(),
            balanceAfterMinor: plan.balanceAfterMinor.toString(),
            currencyCode: card.currencyCode,
          },
        });

        return { status: 200, body: await this.loadOne(tx, approval.id, actor) };
      },
    );
    return unwrapIdempotent(outcome);
  }

  async reject(actor: ActorContext, approvalId: string, body: RejectApprovalBody, meta: RequestMeta): Promise<ApprovalDto> {
    return this.decideWithoutExecution(actor, approvalId, meta, 'rejected', body.reason);
  }

  async cancel(actor: ActorContext, approvalId: string, meta: RequestMeta): Promise<ApprovalDto> {
    return this.decideWithoutExecution(actor, approvalId, meta, 'cancelled', null);
  }

  private async decideWithoutExecution(
    actor: ActorContext,
    approvalId: string,
    meta: RequestMeta,
    status: 'rejected' | 'cancelled',
    reason: string | null,
  ): Promise<ApprovalDto> {
    const action = status === 'rejected' ? 'admin.approval.reject' : 'admin.approval.cancel';
    const result = await this.database.db.transaction(async (tx): Promise<Outcome<ApprovalDto>> => {
      const deny = async (code: number, errorCode: string, message: string): Promise<Outcome<ApprovalDto>> => {
        await this.audit.record(
          {
            action,
            outcome: 'denied',
            actor,
            meta,
            targetType: 'approval_request',
            targetId: approvalId,
            metadata: { reason: errorCode },
          },
          tx,
        );
        return { status: code, body: errorBody(code, errorCode, message) };
      };

      const [approval] = await tx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, approvalId))
        .limit(1)
        .for('update');
      if (!approval) return deny(404, 'APPROVAL_NOT_FOUND', 'Approval request not found');
      if (approval.status !== 'pending') {
        return deny(409, 'APPROVAL_NOT_PENDING', `This request is already ${approval.status}`);
      }
      const isRequester = approval.requestedByAdminId === actor.actorId;
      if (status === 'rejected' && isRequester) {
        return deny(403, 'SELF_DECISION_FORBIDDEN', 'A different admin must reject this request; cancel it instead');
      }
      if (status === 'cancelled' && !isRequester) {
        return deny(403, 'NOT_REQUESTER', 'Only the requester can cancel this request');
      }

      const now = new Date();
      await tx
        .update(approvalRequests)
        .set({ status, decidedByAdminId: actor.actorId, decidedAt: now, decisionReason: reason, updatedAt: now })
        .where(eq(approvalRequests.id, approval.id));
      await this.audit.record(
        {
          action,
          outcome: 'success',
          actor,
          meta,
          targetType: 'approval_request',
          targetId: approval.id,
          metadata: { type: approval.actionType, requestedBy: approval.requestedByAdminId, reason },
        },
        tx,
      );
      return { status: 200, body: await this.loadOne(tx, approval.id, actor) };
    });

    if (result.status >= 400) {
      const error = result.body as ErrorBody;
      throw new ApiException(result.status, error.code, error.message);
    }
    return result.body as ApprovalDto;
  }

  async list(actor: ActorContext, status: ApprovalStatus | 'all', cardId?: string): Promise<ApprovalListDto> {
    const filters: SQL[] = [];
    if (status !== 'all') filters.push(eq(approvalRequests.status, status));
    if (cardId) filters.push(eq(payloadCardId, cardId));
    return { items: await this.query(this.database.db, and(...filters), actor, 100) };
  }

  async get(actor: ActorContext, approvalId: string): Promise<ApprovalDto> {
    const [dto] = await this.query(this.database.db, eq(approvalRequests.id, approvalId), actor, 1);
    if (!dto) throw new ApiException(HttpStatus.NOT_FOUND, 'APPROVAL_NOT_FOUND', 'Approval request not found');
    return dto;
  }

  async listForCards(ex: DbExecutor, actor: ActorContext, cardIds: readonly string[]): Promise<ApprovalDto[]> {
    if (cardIds.length === 0) return [];
    return this.query(ex, inArray(payloadCardId, [...cardIds]), actor, 100);
  }

  private async loadOne(ex: DbExecutor, approvalId: string, actor: ActorContext): Promise<ApprovalDto> {
    const [dto] = await this.query(ex, eq(approvalRequests.id, approvalId), actor, 1);
    if (!dto) throw new Error(`Approval ${approvalId} disappeared`);
    return dto;
  }

  private async query(ex: DbExecutor, where: SQL | undefined, actor: ActorContext, limit: number): Promise<ApprovalDto[]> {
    const requester = alias(users, 'requester');
    const decider = alias(users, 'decider');
    const rows = await ex
      .select({ approval: approvalRequests, requester, decider })
      .from(approvalRequests)
      .innerJoin(requester, eq(requester.id, approvalRequests.requestedByAdminId))
      .leftJoin(decider, eq(decider.id, approvalRequests.decidedByAdminId))
      .where(where)
      .orderBy(desc(approvalRequests.createdAt), desc(approvalRequests.id))
      .limit(limit);
    return rows.map(({ approval, requester: req, decider: dec }) => toApprovalDto(approval, req, dec, actor));
  }
}

function toApprovalDto(
  approval: ApprovalRow,
  requester: typeof users.$inferSelect,
  decider: typeof users.$inferSelect | null,
  viewer: ActorContext,
): ApprovalDto {
  const payload = approval.payloadJson as CorrectionPayload;
  const before = approval.beforeSnapshotJson as CorrectionSnapshot;
  const after = approval.afterPreviewJson as CorrectionPreview;
  const pending = approval.status === 'pending';
  const isRequester = approval.requestedByAdminId === viewer.actorId;
  return {
    id: approval.id,
    actionType: approval.actionType as ApprovalDto['actionType'],
    status: approval.status,
    targetType: approval.targetType,
    targetId: approval.targetId,
    reason: approval.reason,
    cardId: payload.cardId,
    maskedCode: before.maskedCode,
    currencyCode: payload.currencyCode,
    amountMinor: payload.amountMinor,
    deltaMinor: after.deltaMinor,
    direction: payload.direction,
    sourceReference: payload.sourceReference ?? null,
    before: { balanceMinor: before.balanceMinor, status: before.status },
    after: { balanceMinor: after.balanceMinor, status: after.status },
    ledgerPreview: after.ledgerLines,
    requestedBy: { id: requester.id, displayName: requester.displayName, email: requester.email },
    requestedAt: approval.createdAt.toISOString(),
    decidedBy: decider ? { id: decider.id, displayName: decider.displayName, email: decider.email } : null,
    decidedAt: approval.decidedAt ? approval.decidedAt.toISOString() : null,
    decisionReason: approval.decisionReason,
    executedLedgerTxId: approval.executedLedgerTxId,
    viewerCanDecide: pending && !isRequester && hasPermission(viewer.role, 'admin:approvals:decide'),
    viewerCanCancel: pending && isRequester,
  };
}
