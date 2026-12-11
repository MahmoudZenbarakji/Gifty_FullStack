import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { ActorContext } from '@gifty/config';
import type {
  AdminMerchantDetailDto,
  AdminMerchantDto,
  AdminProductDto,
  CatalogCategoryDto,
  CreateAdminMerchantBody,
  CreateAdminProductBody,
  CreateCatalogCategoryBody,
  ListDto,
  UpdateAdminMerchantBody,
  UpdateAdminProductBody,
  UpdateCatalogCategoryBody,
} from '@gifty/contracts';
import {
  catalogCategories,
  giftCardProducts,
  merchantBranches,
  merchants,
  type DatabaseHandle,
} from '@gifty/db';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { AuditService } from '../common/audit.service';
import { ApiException } from '../common/errors';
import type { RequestMeta } from '../common/request-context';
import { AdminStaffService } from './admin-staff.service';

type CategoryRow = typeof catalogCategories.$inferSelect;
type MerchantRow = typeof merchants.$inferSelect;
type ProductRow = typeof giftCardProducts.$inferSelect;
type BranchRow = typeof merchantBranches.$inferSelect;

function toCategoryDto(row: CategoryRow): CatalogCategoryDto {
  return {
    id: row.id,
    slug: row.slug,
    nameAr: row.nameAr,
    nameEn: row.nameEn,
    sortOrder: row.sortOrder,
    status: row.status,
  };
}

function toProductDto(row: ProductRow): AdminProductDto {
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

function toMerchantDto(
  row: MerchantRow,
  counts: { productCount: number; branchCount: number },
): AdminMerchantDto {
  return {
    id: row.id,
    slug: row.slug,
    legalName: row.legalName,
    displayNameAr: row.displayNameAr,
    displayNameEn: row.displayNameEn,
    currencyCode: row.currencyCode,
    category: row.category,
    brandColor: row.brandColor,
    commissionBps: row.commissionBps,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    productCount: counts.productCount,
    branchCount: counts.branchCount,
  };
}

function toBranchDto(row: BranchRow) {
  return {
    id: row.id,
    code: row.code,
    nameAr: row.nameAr,
    nameEn: row.nameEn,
    city: row.city,
    address: row.address,
    status: row.status,
  };
}

@Injectable()
export class AdminCatalogService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    private readonly audit: AuditService,
    private readonly staff: AdminStaffService,
  ) {}

  async listCategories(): Promise<ListDto<CatalogCategoryDto>> {
    const rows = await this.database.db
      .select()
      .from(catalogCategories)
      .orderBy(asc(catalogCategories.sortOrder), asc(catalogCategories.slug));
    return { items: rows.map(toCategoryDto) };
  }

  async createCategory(
    actor: ActorContext,
    body: CreateCatalogCategoryBody,
    meta: RequestMeta,
  ): Promise<CatalogCategoryDto> {
    const slug = body.slug;
    const [existing] = await this.database.db
      .select({ id: catalogCategories.id })
      .from(catalogCategories)
      .where(eq(catalogCategories.slug, slug))
      .limit(1);
    if (existing) {
      throw new ApiException(HttpStatus.CONFLICT, 'CATEGORY_SLUG_TAKEN', 'Category slug already exists');
    }

    const [row] = await this.database.db
      .insert(catalogCategories)
      .values({
        slug,
        nameAr: body.nameAr,
        nameEn: body.nameEn,
        sortOrder: body.sortOrder ?? 0,
        status: body.status ?? 'active',
      })
      .returning();
    if (!row) throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, 'INTERNAL', 'Category insert failed');

    await this.audit.record({
      action: 'admin.catalog.category_created',
      outcome: 'success',
      actor,
      meta,
      targetType: 'catalog_category',
      targetId: row.id,
      metadata: { slug: row.slug },
    });
    return toCategoryDto(row);
  }

  async updateCategory(
    actor: ActorContext,
    id: string,
    body: UpdateCatalogCategoryBody,
    meta: RequestMeta,
  ): Promise<CatalogCategoryDto> {
    const [current] = await this.database.db.select().from(catalogCategories).where(eq(catalogCategories.id, id)).limit(1);
    if (!current) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'CATEGORY_NOT_FOUND', 'Category not found');
    }

    const [row] = await this.database.db
      .update(catalogCategories)
      .set({
        ...(body.nameAr !== undefined ? { nameAr: body.nameAr } : {}),
        ...(body.nameEn !== undefined ? { nameEn: body.nameEn } : {}),
        ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(catalogCategories.id, id))
      .returning();
    if (!row) throw new ApiException(HttpStatus.NOT_FOUND, 'CATEGORY_NOT_FOUND', 'Category not found');

    await this.audit.record({
      action: 'admin.catalog.category_updated',
      outcome: 'success',
      actor,
      meta,
      targetType: 'catalog_category',
      targetId: row.id,
      metadata: { slug: row.slug, fields: Object.keys(body) },
    });
    return toCategoryDto(row);
  }

  async listMerchants(): Promise<ListDto<AdminMerchantDto>> {
    const merchantRows = await this.database.db.select().from(merchants).orderBy(asc(merchants.displayNameEn));
    if (merchantRows.length === 0) return { items: [] };

    const ids = merchantRows.map((row) => row.id);
    const [productCounts, branchCounts] = await Promise.all([
      this.database.db
        .select({ merchantId: giftCardProducts.merchantId, n: count() })
        .from(giftCardProducts)
        .where(inArray(giftCardProducts.merchantId, ids))
        .groupBy(giftCardProducts.merchantId),
      this.database.db
        .select({ merchantId: merchantBranches.merchantId, n: count() })
        .from(merchantBranches)
        .where(inArray(merchantBranches.merchantId, ids))
        .groupBy(merchantBranches.merchantId),
    ]);
    const productsBy = new Map(productCounts.map((row) => [row.merchantId, Number(row.n)]));
    const branchesBy = new Map(branchCounts.map((row) => [row.merchantId, Number(row.n)]));

    return {
      items: merchantRows.map((merchant) =>
        toMerchantDto(merchant, {
          productCount: productsBy.get(merchant.id) ?? 0,
          branchCount: branchesBy.get(merchant.id) ?? 0,
        }),
      ),
    };
  }

  async getMerchant(id: string): Promise<AdminMerchantDetailDto> {
    const [merchant] = await this.database.db.select().from(merchants).where(eq(merchants.id, id)).limit(1);
    if (!merchant) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'MERCHANT_NOT_FOUND', 'Merchant not found');
    }
    const [branches, products, productCountRow, branchCountRow, staff] = await Promise.all([
      this.database.db
        .select()
        .from(merchantBranches)
        .where(eq(merchantBranches.merchantId, id))
        .orderBy(asc(merchantBranches.code)),
      this.database.db
        .select()
        .from(giftCardProducts)
        .where(eq(giftCardProducts.merchantId, id))
        .orderBy(desc(giftCardProducts.createdAt)),
      this.database.db.select({ n: count() }).from(giftCardProducts).where(eq(giftCardProducts.merchantId, id)),
      this.database.db.select({ n: count() }).from(merchantBranches).where(eq(merchantBranches.merchantId, id)),
      this.staff.listMerchantStaff(id),
    ]);

    return {
      ...toMerchantDto(merchant, {
        productCount: Number(productCountRow[0]?.n ?? 0),
        branchCount: Number(branchCountRow[0]?.n ?? 0),
      }),
      branches: branches.map(toBranchDto),
      products: products.map(toProductDto),
      staff,
    };
  }

  async createMerchant(
    actor: ActorContext,
    body: CreateAdminMerchantBody,
    meta: RequestMeta,
  ): Promise<AdminMerchantDetailDto> {
    if (body.category) {
      await this.assertCategoryAssignable(body.category);
    }

    const [existing] = await this.database.db
      .select({ id: merchants.id })
      .from(merchants)
      .where(eq(merchants.slug, body.slug))
      .limit(1);
    if (existing) {
      throw new ApiException(HttpStatus.CONFLICT, 'MERCHANT_SLUG_TAKEN', 'Merchant slug already exists');
    }

    const merchantId = await this.database.db.transaction(async (tx) => {
      const [merchant] = await tx
        .insert(merchants)
        .values({
          slug: body.slug,
          legalName: body.legalName,
          displayNameAr: body.displayNameAr,
          displayNameEn: body.displayNameEn,
          category: body.category ?? null,
          brandColor: body.brandColor ?? null,
          commissionBps: body.commissionBps ?? 0,
          status: body.status ?? 'active',
        })
        .returning({ id: merchants.id });
      if (!merchant) throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, 'INTERNAL', 'Merchant insert failed');

      if (body.branch) {
        await tx.insert(merchantBranches).values({
          merchantId: merchant.id,
          code: body.branch.code,
          nameAr: body.branch.nameAr,
          nameEn: body.branch.nameEn,
          city: body.branch.city,
          address: body.branch.address ?? null,
        });
      }
      return merchant.id;
    });

    await this.audit.record({
      action: 'admin.catalog.merchant_created',
      outcome: 'success',
      actor,
      meta,
      targetType: 'merchant',
      targetId: merchantId,
      metadata: {
        slug: body.slug,
        category: body.category ?? null,
        commissionBps: body.commissionBps ?? 0,
        hasBranch: Boolean(body.branch),
      },
    });

    return this.getMerchant(merchantId);
  }

  async updateMerchant(
    actor: ActorContext,
    id: string,
    body: UpdateAdminMerchantBody,
    meta: RequestMeta,
  ): Promise<AdminMerchantDetailDto> {
    const [current] = await this.database.db.select().from(merchants).where(eq(merchants.id, id)).limit(1);
    if (!current) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'MERCHANT_NOT_FOUND', 'Merchant not found');
    }
    if (body.category) {
      await this.assertCategoryAssignable(body.category);
    }

    const [row] = await this.database.db
      .update(merchants)
      .set({
        ...(body.legalName !== undefined ? { legalName: body.legalName } : {}),
        ...(body.displayNameAr !== undefined ? { displayNameAr: body.displayNameAr } : {}),
        ...(body.displayNameEn !== undefined ? { displayNameEn: body.displayNameEn } : {}),
        ...(body.category !== undefined ? { category: body.category } : {}),
        ...(body.brandColor !== undefined ? { brandColor: body.brandColor } : {}),
        ...(body.commissionBps !== undefined ? { commissionBps: body.commissionBps } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(merchants.id, id))
      .returning({ id: merchants.id });
    if (!row) throw new ApiException(HttpStatus.NOT_FOUND, 'MERCHANT_NOT_FOUND', 'Merchant not found');

    await this.audit.record({
      action: 'admin.catalog.merchant_updated',
      outcome: 'success',
      actor,
      meta,
      targetType: 'merchant',
      targetId: id,
      metadata: { slug: current.slug, fields: Object.keys(body) },
    });

    return this.getMerchant(id);
  }

  async createProduct(
    actor: ActorContext,
    merchantId: string,
    body: CreateAdminProductBody,
    meta: RequestMeta,
  ): Promise<AdminProductDto> {
    const [merchant] = await this.database.db
      .select({ id: merchants.id, currencyCode: merchants.currencyCode, slug: merchants.slug })
      .from(merchants)
      .where(eq(merchants.id, merchantId))
      .limit(1);
    if (!merchant) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'MERCHANT_NOT_FOUND', 'Merchant not found');
    }

    this.assertProductBounds(body.minAmountMinor, body.maxAmountMinor, body.fixedAmountsMinor, body.allowCustomAmount);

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
      action: 'admin.catalog.product_created',
      outcome: 'success',
      actor,
      meta,
      targetType: 'gift_card_product',
      targetId: row.id,
      metadata: { merchantId, merchantSlug: merchant.slug, nameEn: row.nameEn },
    });
    return toProductDto(row);
  }

  async updateProduct(
    actor: ActorContext,
    productId: string,
    body: UpdateAdminProductBody,
    meta: RequestMeta,
  ): Promise<AdminProductDto> {
    const [current] = await this.database.db.select().from(giftCardProducts).where(eq(giftCardProducts.id, productId)).limit(1);
    if (!current) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'PRODUCT_NOT_FOUND', 'Product not found');
    }

    const minAmountMinor = body.minAmountMinor ?? current.minAmountMinor.toString();
    const maxAmountMinor = body.maxAmountMinor ?? current.maxAmountMinor.toString();
    const fixedAmountsMinor =
      body.fixedAmountsMinor ?? ((current.fixedAmountsJson as string[]) ?? []);
    const allowCustomAmount = body.allowCustomAmount ?? current.allowCustomAmount;
    this.assertProductBounds(minAmountMinor, maxAmountMinor, fixedAmountsMinor, allowCustomAmount);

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
      .where(eq(giftCardProducts.id, productId))
      .returning();
    if (!row) throw new ApiException(HttpStatus.NOT_FOUND, 'PRODUCT_NOT_FOUND', 'Product not found');

    await this.audit.record({
      action: 'admin.catalog.product_updated',
      outcome: 'success',
      actor,
      meta,
      targetType: 'gift_card_product',
      targetId: row.id,
      metadata: { merchantId: row.merchantId, fields: Object.keys(body) },
    });
    return toProductDto(row);
  }

  private async assertCategoryAssignable(slug: string): Promise<void> {
    const [row] = await this.database.db
      .select({ id: catalogCategories.id, status: catalogCategories.status })
      .from(catalogCategories)
      .where(eq(catalogCategories.slug, slug))
      .limit(1);
    if (!row) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'CATEGORY_NOT_FOUND', 'Unknown category slug');
    }
    if (row.status !== 'active') {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'CATEGORY_INACTIVE', 'Category is not active');
    }
  }

  private assertProductBounds(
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
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'INVALID_AMOUNT',
          'Each fixed amount must fall within min/max',
        );
      }
    }
  }
}
