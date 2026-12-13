import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { ActorContext } from '@gifty/config';
import { createMoney } from '@gifty/config';
import type {
  CreateMerchantProductBody,
  IssueExceptionCardBody,
  MerchantExceptionIssueDto,
  MerchantProductDto,
  MerchantProductsListDto,
  UpdateMerchantProductBody,
} from '@gifty/contracts';
import {
  catalogCategories,
  enqueueOutboxEvent,
  ensureLedgerAccount,
  giftCardProducts,
  giftCards,
  merchants,
  orders,
  postLedgerTransaction,
  runIdempotent,
  users,
  type DatabaseHandle,
  type DbTransaction,
} from '@gifty/db';
import {
  cardCodeLastFour,
  encryptCardCode,
  generateCardCode,
  generateOrderNumber,
  hashCardCode,
  maskCardCode,
  maskDestination,
  normalizeDestination,
} from '@gifty/domain';
import { AuditService } from '../common/audit.service';
import { ApiException, errorBody, type ErrorBody } from '../common/errors';
import { unwrapIdempotent } from '../common/idempotent';
import { RateLimiter } from '../common/rate-limiter';
import type { RequestMeta } from '../common/request-context';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { LEDGER_TX_CARD_ISSUE } from '../cards/card-issuance.service';

type ProductRow = typeof giftCardProducts.$inferSelect;

function requireMerchantId(actor: ActorContext): string {
  if (!actor.merchantId) {
    throw new ApiException(HttpStatus.FORBIDDEN, 'MERCHANT_SCOPE_REQUIRED', 'This account is not assigned to a merchant');
  }
  return actor.merchantId;
}

function toProductDto(row: ProductRow): MerchantProductDto {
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
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function assertProductBounds(
  minAmountMinor: string,
  maxAmountMinor: string,
  fixedAmountsMinor: readonly string[],
  allowCustomAmount: boolean,
): void {
  const min = BigInt(minAmountMinor);
  const max = BigInt(maxAmountMinor);
  if (min <= 0n || max < min) {
    throw new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_AMOUNT', 'Amount bounds must satisfy 0 < min <= max');
  }
  if (!allowCustomAmount && fixedAmountsMinor.length === 0) {
    throw new ApiException(
      HttpStatus.BAD_REQUEST,
      'VALIDATION_FAILED',
      'Provide fixed amounts or allow a custom amount',
    );
  }
  for (const amount of fixedAmountsMinor) {
    const n = BigInt(amount);
    if (n < min || n > max) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_AMOUNT', 'Each fixed amount must fall within min/max');
    }
  }
}

function amountAllowedForProduct(product: ProductRow, amountMinor: bigint): boolean {
  const fixed = ((product.fixedAmountsJson as string[]) ?? []).map((v) => BigInt(v));
  if (fixed.includes(amountMinor)) return true;
  return product.allowCustomAmount && amountMinor >= product.minAmountMinor && amountMinor <= product.maxAmountMinor;
}

/**
 * Merchant-owned sellable templates + the logged exception issue path.
 * Category is always inherited from the merchant's onboarding slug — never chosen in these APIs.
 */
@Injectable()
export class MerchantProductsService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async list(actor: ActorContext): Promise<MerchantProductsListDto> {
    const merchantId = requireMerchantId(actor);
    const [merchant] = await this.database.db.select().from(merchants).where(eq(merchants.id, merchantId)).limit(1);
    if (!merchant) {
      throw new ApiException(HttpStatus.FORBIDDEN, 'MERCHANT_SCOPE_REQUIRED', 'This account is not assigned to a merchant');
    }

    const [category, products] = await Promise.all([
      merchant.category
        ? this.database.db
            .select()
            .from(catalogCategories)
            .where(eq(catalogCategories.slug, merchant.category))
            .limit(1)
            .then((rows) => rows[0] ?? null)
        : Promise.resolve(null),
      this.database.db
        .select()
        .from(giftCardProducts)
        .where(eq(giftCardProducts.merchantId, merchantId))
        .orderBy(desc(giftCardProducts.createdAt)),
    ]);

    return {
      category: category
        ? {
            slug: category.slug,
            nameAr: category.nameAr,
            nameEn: category.nameEn,
            status: category.status,
          }
        : merchant.category
          ? {
              slug: merchant.category,
              nameAr: merchant.category,
              nameEn: merchant.category,
              status: 'active',
            }
          : null,
      currencyCode: merchant.currencyCode,
      items: products.map(toProductDto),
    };
  }

  async create(
    actor: ActorContext,
    body: CreateMerchantProductBody,
    meta: RequestMeta,
  ): Promise<MerchantProductDto> {
    const merchantId = requireMerchantId(actor);
    const [merchant] = await this.database.db
      .select({
        id: merchants.id,
        currencyCode: merchants.currencyCode,
        slug: merchants.slug,
        category: merchants.category,
        status: merchants.status,
      })
      .from(merchants)
      .where(eq(merchants.id, merchantId))
      .limit(1);
    if (!merchant || merchant.status !== 'active') {
      throw new ApiException(HttpStatus.FORBIDDEN, 'MERCHANT_INACTIVE', 'Merchant is not active');
    }

    assertProductBounds(body.minAmountMinor, body.maxAmountMinor, body.fixedAmountsMinor, body.allowCustomAmount);

    const [row] = await this.database.db
      .insert(giftCardProducts)
      .values({
        merchantId,
        nameAr: body.nameAr,
        nameEn: body.nameEn,
        descriptionAr: body.descriptionAr ?? null,
        descriptionEn: body.descriptionEn ?? null,
        currencyCode: merchant.currencyCode,
        fixedAmountsJson: [...body.fixedAmountsMinor],
        allowCustomAmount: body.allowCustomAmount,
        minAmountMinor: BigInt(body.minAmountMinor),
        maxAmountMinor: BigInt(body.maxAmountMinor),
        validityDays: body.validityDays,
        status: body.status ?? 'active',
      })
      .returning();
    if (!row) throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, 'INTERNAL', 'Product insert failed');

    await this.audit.record({
      action: 'merchant.product.created',
      outcome: 'success',
      actor,
      meta,
      targetType: 'gift_card_product',
      targetId: row.id,
      metadata: {
        merchantId,
        merchantSlug: merchant.slug,
        category: merchant.category,
        nameEn: row.nameEn,
      },
    });
    return toProductDto(row);
  }

  async update(
    actor: ActorContext,
    productId: string,
    body: UpdateMerchantProductBody,
    meta: RequestMeta,
  ): Promise<MerchantProductDto> {
    const merchantId = requireMerchantId(actor);
    const [current] = await this.database.db
      .select()
      .from(giftCardProducts)
      .where(and(eq(giftCardProducts.id, productId), eq(giftCardProducts.merchantId, merchantId)))
      .limit(1);
    if (!current) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    const minAmountMinor = body.minAmountMinor ?? current.minAmountMinor.toString();
    const maxAmountMinor = body.maxAmountMinor ?? current.maxAmountMinor.toString();
    const fixedAmountsMinor = body.fixedAmountsMinor ?? ((current.fixedAmountsJson as string[]) ?? []);
    const allowCustomAmount = body.allowCustomAmount ?? current.allowCustomAmount;
    assertProductBounds(minAmountMinor, maxAmountMinor, fixedAmountsMinor, allowCustomAmount);

    const [row] = await this.database.db
      .update(giftCardProducts)
      .set({
        ...(body.nameAr !== undefined ? { nameAr: body.nameAr } : {}),
        ...(body.nameEn !== undefined ? { nameEn: body.nameEn } : {}),
        ...(body.descriptionAr !== undefined ? { descriptionAr: body.descriptionAr } : {}),
        ...(body.descriptionEn !== undefined ? { descriptionEn: body.descriptionEn } : {}),
        ...(body.fixedAmountsMinor !== undefined ? { fixedAmountsJson: [...body.fixedAmountsMinor] } : {}),
        ...(body.allowCustomAmount !== undefined ? { allowCustomAmount: body.allowCustomAmount } : {}),
        ...(body.minAmountMinor !== undefined ? { minAmountMinor: BigInt(body.minAmountMinor) } : {}),
        ...(body.maxAmountMinor !== undefined ? { maxAmountMinor: BigInt(body.maxAmountMinor) } : {}),
        ...(body.validityDays !== undefined ? { validityDays: body.validityDays } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        updatedAt: sql`now()`,
      })
      .where(and(eq(giftCardProducts.id, productId), eq(giftCardProducts.merchantId, merchantId)))
      .returning();
    if (!row) throw new ApiException(HttpStatus.NOT_FOUND, 'PRODUCT_NOT_FOUND', 'Product not found');

    const [merchant] = await this.database.db
      .select({ category: merchants.category })
      .from(merchants)
      .where(eq(merchants.id, merchantId))
      .limit(1);

    await this.audit.record({
      action: 'merchant.product.updated',
      outcome: 'success',
      actor,
      meta,
      targetType: 'gift_card_product',
      targetId: row.id,
      metadata: { merchantId, category: merchant?.category ?? null, fields: Object.keys(body) },
    });
    return toProductDto(row);
  }

  /**
   * Exception one-off issue: compensation / in-store gift.
   * Amount must match an owned product template; category is auto-bound from the merchant.
   * Creates a paid order + card + ledger liability funded by MERCHANT_EXCEPTION_RECEIVABLE.
   */
  async issueException(
    actor: ActorContext,
    body: IssueExceptionCardBody,
    key: string,
    meta: RequestMeta,
  ): Promise<MerchantExceptionIssueDto> {
    const merchantId = requireMerchantId(actor);
    await this.limiter.hit({ key: `merchant-exception:${merchantId}`, limit: 30, windowSeconds: 86_400 });

    const phone = normalizeDestination('sms', body.customerPhone);
    if (!phone) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_DESTINATION', 'Invalid Syrian mobile number');
    }

    const outcome = await runIdempotent<MerchantExceptionIssueDto | ErrorBody>(
      this.database.db,
      {
        actorRealm: 'merchant_staff',
        actorId: actor.actorId,
        endpoint: 'POST /merchant/cards/exception-issue',
        idempotencyKey: key,
      },
      { ...body, customerPhone: phone },
      async (tx) => {
        const [merchant] = await tx
          .select()
          .from(merchants)
          .where(eq(merchants.id, merchantId))
          .limit(1);
        if (!merchant || merchant.status !== 'active') {
          return { status: 403, body: errorBody(403, 'MERCHANT_INACTIVE', 'Merchant is not active') };
        }
        if (!merchant.category) {
          return {
            status: 422,
            body: errorBody(
              422,
              'CATEGORY_REQUIRED',
              'Merchant has no onboarding category; ask GIFTY admin to assign one before exception issues',
            ),
          };
        }

        const [product] = await tx
          .select()
          .from(giftCardProducts)
          .where(
            and(
              eq(giftCardProducts.id, body.productId),
              eq(giftCardProducts.merchantId, merchantId),
              eq(giftCardProducts.status, 'active'),
            ),
          )
          .limit(1);
        if (!product) {
          return { status: 404, body: errorBody(404, 'PRODUCT_NOT_FOUND', 'Active product template not found') };
        }

        const amount = BigInt(body.amountMinor);
        if (!amountAllowedForProduct(product, amount)) {
          return {
            status: 422,
            body: errorBody(422, 'INVALID_AMOUNT', 'Amount must match the selected product template tiers or range'),
          };
        }

        const customerId = await this.findOrCreateCustomer(tx, phone, body.customerDisplayName);
        const issuedAt = new Date();
        const money = createMoney(amount, product.currencyCode);

        let orderId: string | undefined;
        let orderNumber: string | undefined;
        for (let attempt = 0; attempt < 5 && !orderId; attempt += 1) {
          orderNumber = generateOrderNumber();
          const [inserted] = await tx
            .insert(orders)
            .values({
              orderNumber,
              customerId,
              productId: product.id,
              merchantId,
              amountMinor: money.amountMinor,
              currencyCode: product.currencyCode,
              status: 'paid',
              paymentMethod: 'merchant_exception',
              paidAt: issuedAt,
            })
            .onConflictDoNothing({ target: orders.orderNumber })
            .returning({ id: orders.id, orderNumber: orders.orderNumber });
          orderId = inserted?.id;
          orderNumber = inserted?.orderNumber ?? orderNumber;
        }
        if (!orderId || !orderNumber) {
          throw new Error('Could not allocate a unique order number for exception issue');
        }

        const code = generateCardCode();
        const { encrypted, keyVersion } = encryptCardCode(this.config.secrets.cardCodeKeyring, code);
        const expiresAt = new Date(issuedAt.getTime() + product.validityDays * 86_400_000);

        const [card] = await tx
          .insert(giftCards)
          .values({
            orderId,
            ownerCustomerId: customerId,
            merchantId,
            productId: product.id,
            codeHash: hashCardCode(this.config.secrets.cardCodePepper, code),
            codeEncrypted: encrypted,
            codeKeyVersion: keyVersion,
            codeLast4: cardCodeLastFour(code),
            status: 'active',
            faceValueMinor: money.amountMinor,
            balanceMinor: money.amountMinor,
            currencyCode: product.currencyCode,
            issuedAt,
            expiresAt,
          })
          .returning({ id: giftCards.id });
        if (!card) throw new Error('Failed to insert exception gift card');

        const currency = product.currencyCode;
        const receivable = await ensureLedgerAccount(tx, {
          code: `MERCHANT_EXCEPTION_RECEIVABLE:${merchantId}:${currency}`,
          name: 'Merchant-funded exception card issues (compensation / in-store gift)',
          accountType: 'asset',
          currencyCode: currency,
          merchantId,
        });
        const liability = await ensureLedgerAccount(tx, {
          code: `GIFT_CARD_LIABILITY:${merchantId}:${currency}`,
          name: 'Outstanding gift-card balances',
          accountType: 'liability',
          currencyCode: currency,
          merchantId,
        });

        await postLedgerTransaction(tx, {
          txType: LEDGER_TX_CARD_ISSUE,
          referenceType: 'gift_card',
          referenceId: card.id,
          currencyCode: currency,
          description: `Exception card issue for order ${orderNumber} (${body.reasonKind})`,
          createdByActorId: actor.actorId,
          createdByRealm: actor.realm,
          lines: [
            { accountId: receivable, direction: 'debit', amountMinor: money.amountMinor, currencyCode: currency },
            { accountId: liability, direction: 'credit', amountMinor: money.amountMinor, currencyCode: currency },
          ],
        });

        await enqueueOutboxEvent(tx, {
          aggregateType: 'order',
          aggregateId: orderId,
          eventType: 'ORDER_PAID_MERCHANT_EXCEPTION',
          correlationId: meta.correlationId,
          payload: {
            orderId,
            orderNumber,
            customerId,
            cardId: card.id,
            via: 'merchant_exception',
            reasonKind: body.reasonKind,
            amountMinor: money.amountMinor.toString(),
            currencyCode: currency,
            category: merchant.category,
          },
        });

        await this.audit.record(
          {
            action: 'merchant.card.exception_issued',
            outcome: 'success',
            actor,
            meta,
            targetType: 'gift_card',
            targetId: card.id,
            metadata: {
              orderId,
              orderNumber,
              productId: product.id,
              amountMinor: money.amountMinor.toString(),
              currencyCode: currency,
              category: merchant.category,
              reasonKind: body.reasonKind,
              reason: body.reason,
              customerPhoneMasked: maskDestination(phone),
              // Never store plaintext card code in audit.
            },
          },
          tx,
        );

        const dto: MerchantExceptionIssueDto = {
          cardId: card.id,
          orderId,
          orderNumber,
          productId: product.id,
          amountMinor: money.amountMinor.toString(),
          currencyCode: currency,
          maskedCode: maskCardCode(cardCodeLastFour(code)),
          code,
          expiresAt: expiresAt.toISOString(),
          customerPhoneMasked: maskDestination(phone),
          categorySlug: merchant.category,
          reasonKind: body.reasonKind,
        };
        return { status: 201, body: dto };
      },
    );

    return unwrapIdempotent(outcome);
  }

  private async findOrCreateCustomer(
    tx: DbTransaction,
    phone: string,
    displayName: string | undefined,
  ): Promise<string> {
    const [existing] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.realm, 'customer'), eq(users.phone, phone)))
      .limit(1);
    if (existing) return existing.id;

    await tx
      .insert(users)
      .values({
        realm: 'customer',
        phone,
        displayName: displayName ?? null,
        preferredLocale: 'ar',
      })
      .onConflictDoNothing();

    const [created] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.realm, 'customer'), eq(users.phone, phone)))
      .limit(1);
    if (!created) throw new Error('Failed to find or create customer for exception issue');
    return created.id;
  }
}
