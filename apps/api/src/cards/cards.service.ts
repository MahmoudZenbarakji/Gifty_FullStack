import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, like } from 'drizzle-orm';
import type { ActorContext } from '@gifty/config';
import type {
  CardDetailDto,
  CardHistoryItemDto,
  CardSummaryDto,
  RevealedCodeDto,
} from '@gifty/contracts';
import {
  cardDeductions,
  giftCards,
  ledgerAccounts,
  ledgerEntries,
  ledgerTransactions,
  merchantBranches,
  merchants,
  type DatabaseHandle,
} from '@gifty/db';
import { decryptCardCode } from '@gifty/domain';
import { AuditService } from '../common/audit.service';
import { ApiException } from '../common/errors';
import { RateLimiter } from '../common/rate-limiter';
import type { RequestMeta } from '../common/request-context';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { toCardSummary } from '../commerce/dto';

@Injectable()
export class CardsService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async list(actor: ActorContext): Promise<{ items: CardSummaryDto[] }> {
    const rows = await this.database.db
      .select({ card: giftCards, merchant: merchants })
      .from(giftCards)
      .innerJoin(merchants, eq(merchants.id, giftCards.merchantId))
      .where(eq(giftCards.ownerCustomerId, actor.actorId))
      .orderBy(desc(giftCards.issuedAt));
    return { items: rows.map(({ card, merchant }) => toCardSummary(card, merchant)) };
  }

  async get(actor: ActorContext, cardId: string): Promise<CardDetailDto> {
    const [row] = await this.database.db
      .select({ card: giftCards, merchant: merchants })
      .from(giftCards)
      .innerJoin(merchants, eq(merchants.id, giftCards.merchantId))
      .where(and(eq(giftCards.id, cardId), eq(giftCards.ownerCustomerId, actor.actorId)))
      .limit(1);
    if (!row) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'CARD_NOT_FOUND', 'Card not found');
    }
    return {
      ...toCardSummary(row.card, row.merchant),
      orderId: row.card.orderId,
      history: await this.history(row.card.id, row.card.merchantId),
    };
  }

  /** History is derived from the append-only ledger so it can never disagree with the money. */
  private async history(cardId: string, merchantId: string): Promise<CardHistoryItemDto[]> {
    const rows = await this.database.db
      .select({
        id: ledgerTransactions.id,
        txType: ledgerTransactions.txType,
        createdAt: ledgerTransactions.createdAt,
        direction: ledgerEntries.direction,
        amount: ledgerEntries.amountMinor,
        receiptNumber: cardDeductions.receiptNumber,
        branchNameAr: merchantBranches.nameAr,
        branchNameEn: merchantBranches.nameEn,
      })
      .from(ledgerTransactions)
      .innerJoin(ledgerEntries, eq(ledgerEntries.transactionId, ledgerTransactions.id))
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
      .leftJoin(cardDeductions, eq(cardDeductions.ledgerTransactionId, ledgerTransactions.id))
      .leftJoin(merchantBranches, eq(merchantBranches.id, cardDeductions.branchId))
      .where(
        and(
          eq(ledgerTransactions.referenceType, 'gift_card'),
          eq(ledgerTransactions.referenceId, cardId),
          like(ledgerAccounts.code, 'GIFT_CARD_LIABILITY:%'),
          eq(ledgerAccounts.merchantId, merchantId),
        ),
      )
      .orderBy(asc(ledgerTransactions.createdAt), asc(ledgerTransactions.id));

    let balance = 0n;
    return rows.map((row) => {
      balance += row.direction === 'credit' ? row.amount : -row.amount;
      const type: CardHistoryItemDto['type'] =
        row.txType === 'card_issue' ? 'issued' : row.txType === 'card_deduct' ? 'deduction' : 'adjustment';
      return {
        id: row.id,
        type,
        amountMinor: row.amount.toString(),
        balanceAfterMinor: balance.toString(),
        occurredAt: row.createdAt.toISOString(),
        ...(type === 'deduction'
          ? {
              branchNameAr: row.branchNameAr,
              branchNameEn: row.branchNameEn,
              receiptNumber: row.receiptNumber,
            }
          : {}),
      };
    });
  }

  async reveal(actor: ActorContext, cardId: string, meta: RequestMeta): Promise<RevealedCodeDto> {
    await this.limiter.hit({ key: `card-reveal:${actor.actorId}`, limit: 30, windowSeconds: 3600 });
    const [card] = await this.database.db
      .select()
      .from(giftCards)
      .where(and(eq(giftCards.id, cardId), eq(giftCards.ownerCustomerId, actor.actorId)))
      .limit(1);
    if (!card) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'CARD_NOT_FOUND', 'Card not found');
    }
    const code = decryptCardCode(this.config.secrets.cardCodeKeyring, card.codeEncrypted);
    await this.audit.record({
      action: 'card.code_reveal',
      outcome: 'success',
      actor,
      meta,
      targetType: 'gift_card',
      targetId: card.id,
    });
    return { cardId: card.id, code };
  }
}
