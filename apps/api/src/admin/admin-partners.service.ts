import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { asc, count, eq, inArray, sql } from 'drizzle-orm';
import type { ActorContext } from '@gifty/config';
import type {
  AdminPartnerDetailDto,
  AdminPartnerDto,
  AdminPartnerShopDto,
  CreateAdminPartnerBody,
  ListDto,
  UpdateAdminPartnerBody,
} from '@gifty/contracts';
import { partnerShops, partners, userRoles, type DatabaseHandle } from '@gifty/db';
import { AuditService } from '../common/audit.service';
import { ApiException } from '../common/errors';
import type { RequestMeta } from '../common/request-context';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { AdminStaffService } from './admin-staff.service';

type PartnerRow = typeof partners.$inferSelect;
type ShopRow = typeof partnerShops.$inferSelect;

function toShopDto(row: ShopRow): AdminPartnerShopDto {
  return {
    id: row.id,
    code: row.code,
    nameAr: row.nameAr,
    nameEn: row.nameEn,
    city: row.city,
    address: row.address,
    openingHours: row.openingHours,
    status: row.status,
  };
}

function toPartnerDto(
  row: PartnerRow,
  counts: { shopCount: number; staffCount: number },
): AdminPartnerDto {
  return {
    id: row.id,
    slug: row.slug,
    legalName: row.legalName,
    displayNameAr: row.displayNameAr,
    displayNameEn: row.displayNameEn,
    currencyCode: row.currencyCode,
    dailyCashLimitMinor: row.dailyCashLimitMinor.toString(),
    totalCashLimitMinor: row.totalCashLimitMinor.toString(),
    commissionBps: row.commissionBps,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    shopCount: counts.shopCount,
    staffCount: counts.staffCount,
  };
}

@Injectable()
export class AdminPartnersService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    private readonly audit: AuditService,
    private readonly staff: AdminStaffService,
  ) {}

  async listPartners(): Promise<ListDto<AdminPartnerDto>> {
    const rows = await this.database.db.select().from(partners).orderBy(asc(partners.slug));
    if (rows.length === 0) return { items: [] };

    const ids = rows.map((row) => row.id);
    const [shopCounts, staffCounts] = await Promise.all([
      this.database.db
        .select({ partnerId: partnerShops.partnerId, n: count() })
        .from(partnerShops)
        .where(inArray(partnerShops.partnerId, ids))
        .groupBy(partnerShops.partnerId),
      this.database.db
        .select({ partnerId: userRoles.partnerId, n: count() })
        .from(userRoles)
        .where(inArray(userRoles.partnerId, ids))
        .groupBy(userRoles.partnerId),
    ]);

    const shopsBy = new Map(shopCounts.map((row) => [row.partnerId, Number(row.n)]));
    const staffBy = new Map(staffCounts.map((row) => [row.partnerId, Number(row.n)]));

    return {
      items: rows.map((row) =>
        toPartnerDto(row, {
          shopCount: shopsBy.get(row.id) ?? 0,
          staffCount: staffBy.get(row.id) ?? 0,
        }),
      ),
    };
  }

  async getPartner(id: string): Promise<AdminPartnerDetailDto> {
    const [partner] = await this.database.db.select().from(partners).where(eq(partners.id, id)).limit(1);
    if (!partner) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'PARTNER_NOT_FOUND', 'Partner not found');
    }

    const [shops, shopCountRow, staff] = await Promise.all([
      this.database.db
        .select()
        .from(partnerShops)
        .where(eq(partnerShops.partnerId, id))
        .orderBy(asc(partnerShops.code)),
      this.database.db.select({ n: count() }).from(partnerShops).where(eq(partnerShops.partnerId, id)),
      this.staff.listPartnerStaff(id),
    ]);

    return {
      ...toPartnerDto(partner, {
        shopCount: Number(shopCountRow[0]?.n ?? 0),
        staffCount: staff.length,
      }),
      shops: shops.map(toShopDto),
      staff,
    };
  }

  async createPartner(
    actor: ActorContext,
    body: CreateAdminPartnerBody,
    meta: RequestMeta,
  ): Promise<AdminPartnerDetailDto> {
    const [existing] = await this.database.db
      .select({ id: partners.id })
      .from(partners)
      .where(eq(partners.slug, body.slug))
      .limit(1);
    if (existing) {
      throw new ApiException(HttpStatus.CONFLICT, 'PARTNER_SLUG_TAKEN', 'Partner slug already exists');
    }

    const partnerId = await this.database.db.transaction(async (tx) => {
      const [partner] = await tx
        .insert(partners)
        .values({
          slug: body.slug,
          legalName: body.legalName,
          displayNameAr: body.displayNameAr,
          displayNameEn: body.displayNameEn,
          dailyCashLimitMinor: BigInt(body.dailyCashLimitMinor ?? '0'),
          totalCashLimitMinor: BigInt(body.totalCashLimitMinor ?? '0'),
          commissionBps: body.commissionBps ?? 0,
          status: body.status ?? 'active',
        })
        .returning({ id: partners.id });
      if (!partner) throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, 'INTERNAL', 'Partner insert failed');

      if (body.shop) {
        await tx.insert(partnerShops).values({
          partnerId: partner.id,
          code: body.shop.code,
          nameAr: body.shop.nameAr,
          nameEn: body.shop.nameEn,
          city: body.shop.city,
          address: body.shop.address ?? null,
          openingHours: body.shop.openingHours ?? null,
        });
      }
      return partner.id;
    });

    await this.audit.record({
      action: 'admin.partners.partner_created',
      outcome: 'success',
      actor,
      meta,
      targetType: 'partner',
      targetId: partnerId,
      metadata: {
        slug: body.slug,
        commissionBps: body.commissionBps ?? 0,
        hasShop: Boolean(body.shop),
      },
    });

    return this.getPartner(partnerId);
  }

  async updatePartner(
    actor: ActorContext,
    id: string,
    body: UpdateAdminPartnerBody,
    meta: RequestMeta,
  ): Promise<AdminPartnerDetailDto> {
    const [current] = await this.database.db.select({ id: partners.id }).from(partners).where(eq(partners.id, id)).limit(1);
    if (!current) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'PARTNER_NOT_FOUND', 'Partner not found');
    }

    const [row] = await this.database.db
      .update(partners)
      .set({
        ...(body.legalName !== undefined ? { legalName: body.legalName } : {}),
        ...(body.displayNameAr !== undefined ? { displayNameAr: body.displayNameAr } : {}),
        ...(body.displayNameEn !== undefined ? { displayNameEn: body.displayNameEn } : {}),
        ...(body.dailyCashLimitMinor !== undefined
          ? { dailyCashLimitMinor: BigInt(body.dailyCashLimitMinor) }
          : {}),
        ...(body.totalCashLimitMinor !== undefined
          ? { totalCashLimitMinor: BigInt(body.totalCashLimitMinor) }
          : {}),
        ...(body.commissionBps !== undefined ? { commissionBps: body.commissionBps } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(partners.id, id))
      .returning({ id: partners.id });
    if (!row) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'PARTNER_NOT_FOUND', 'Partner not found');
    }

    await this.audit.record({
      action: 'admin.partners.partner_updated',
      outcome: 'success',
      actor,
      meta,
      targetType: 'partner',
      targetId: id,
      metadata: {
        fields: Object.keys(body),
        commissionBps: body.commissionBps ?? null,
        status: body.status ?? null,
      },
    });

    return this.getPartner(id);
  }
}
