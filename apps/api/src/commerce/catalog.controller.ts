import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { and, asc, eq } from 'drizzle-orm';
import type { CatalogCategoryDto, MerchantDto, PartnerShopDto } from '@gifty/contracts';
import {
  catalogCategories,
  giftCardProducts,
  merchants,
  partnerShops,
  partners,
  type DatabaseHandle,
} from '@gifty/db';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { toProductDto } from './dto';

@ApiTags('catalog')
@Controller('catalog')
export class CatalogController {
  constructor(@Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle) {}

  @Get('categories')
  @ApiOperation({ summary: 'Public catalog categories (admin-managed AR/EN labels)' })
  async listCategories(): Promise<{ items: CatalogCategoryDto[] }> {
    const rows = await this.database.db
      .select()
      .from(catalogCategories)
      .where(eq(catalogCategories.status, 'active'))
      .orderBy(asc(catalogCategories.sortOrder), asc(catalogCategories.slug));
    return {
      items: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        nameAr: row.nameAr,
        nameEn: row.nameEn,
        sortOrder: row.sortOrder,
        status: row.status,
      })),
    };
  }

  @Get('merchants')
  @ApiOperation({ summary: 'Public catalog: active merchants with their active gift card products' })
  async listMerchants(): Promise<{ items: MerchantDto[] }> {
    const rows = await this.database.db
      .select({ merchant: merchants, product: giftCardProducts })
      .from(merchants)
      .innerJoin(giftCardProducts, eq(giftCardProducts.merchantId, merchants.id))
      .where(and(eq(merchants.status, 'active'), eq(giftCardProducts.status, 'active')))
      .orderBy(asc(merchants.displayNameEn), asc(giftCardProducts.createdAt));

    const byMerchant = new Map<string, MerchantDto & { products: ReturnType<typeof toProductDto>[] }>();
    for (const { merchant, product } of rows) {
      let entry = byMerchant.get(merchant.id);
      if (!entry) {
        entry = {
          id: merchant.id,
          slug: merchant.slug,
          displayNameAr: merchant.displayNameAr,
          displayNameEn: merchant.displayNameEn,
          currencyCode: merchant.currencyCode,
          category: merchant.category,
          brandColor: merchant.brandColor,
          products: [],
        };
        byMerchant.set(merchant.id, entry);
      }
      entry.products.push(toProductDto(product));
    }
    return { items: [...byMerchant.values()] };
  }

  @Get('partner-shops')
  @ApiOperation({ summary: 'Public list of active partner shops where customers can pay cash' })
  async listPartnerShops(): Promise<{ items: PartnerShopDto[] }> {
    const rows = await this.database.db
      .select({ shop: partnerShops, partner: partners })
      .from(partnerShops)
      .innerJoin(partners, eq(partners.id, partnerShops.partnerId))
      .where(and(eq(partnerShops.status, 'active'), eq(partners.status, 'active')))
      .orderBy(asc(partnerShops.city), asc(partnerShops.nameEn));
    return {
      items: rows.map(({ shop, partner }) => ({
        id: shop.id,
        partnerNameAr: partner.displayNameAr,
        partnerNameEn: partner.displayNameEn,
        nameAr: shop.nameAr,
        nameEn: shop.nameEn,
        city: shop.city,
        address: shop.address,
        openingHours: shop.openingHours,
      })),
    };
  }
}
