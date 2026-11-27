import { Controller, Get, HttpStatus, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import type { ActorContext } from '@gifty/config';
import {
  CurrentActor,
  RequirePermissions,
  RequireRealm,
  RequireTotp,
  type AuthenticatedRequest,
} from '../auth/auth.decorators';
import { RealmAuthGuard } from '../auth/realm-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { sendCsv } from '../common/csv-response';
import { ApiException } from '../common/errors';
import { readRequestMeta } from '../common/request-context';
import { parsePeriod } from './report-period';
import { ReportsService } from './reports.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function optionalUuid(value: string | undefined, field: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (!UUID.test(value)) throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', `${field} must be a UUID`);
  return value;
}

/** Partner reports: whole partner for partner admins, own shop for shop managers. */
@ApiTags('partner')
@Controller('partner')
@UseGuards(RealmAuthGuard, RolesGuard)
@RequireRealm('partner_staff')
@RequireTotp()
export class PartnerReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('reports/summary')
  @RequirePermissions('partner:reports:read')
  @ApiOperation({ summary: 'Redeem volume, voids, commission and settlement progress (?from=&to=&shopId=)' })
  summary(
    @CurrentActor() actor: ActorContext,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('shopId') shopId: string | undefined,
  ) {
    return this.reports.partnerReport(actor, parsePeriod(from, to), optionalUuid(shopId, 'shopId'));
  }

  @Get('reports/redemptions')
  @RequirePermissions('partner:reports:read')
  @ApiOperation({ summary: 'Redemptions in the period (max 5000 rows)' })
  redemptions(
    @CurrentActor() actor: ActorContext,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('shopId') shopId: string | undefined,
  ) {
    return this.reports.partnerRedemptions(actor, parsePeriod(from, to), optionalUuid(shopId, 'shopId'));
  }

  @Get('reports/redemptions.csv')
  @RequirePermissions('partner:reports:read')
  @ApiOperation({ summary: 'CSV export of redemptions (audit-logged)' })
  async redemptionsCsv(
    @CurrentActor() actor: ActorContext,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('shopId') shopId: string | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.reports.partnerRedemptionsCsv(
      actor,
      parsePeriod(from, to),
      optionalUuid(shopId, 'shopId'),
      readRequestMeta(request),
    );
    return sendCsv(reply, result);
  }

  @Get('settlements')
  @RequirePermissions('partner:reports:read')
  @ApiOperation({ summary: 'Approved and settled settlements for this partner' })
  settlements(@CurrentActor() actor: ActorContext) {
    return this.reports.partnerSettlements(actor);
  }
}

/** Merchant reports: whole merchant for merchant admins, own branch for branch managers. */
@ApiTags('merchant')
@Controller('merchant')
@UseGuards(RealmAuthGuard, RolesGuard)
@RequireRealm('merchant_staff')
@RequireTotp()
export class MerchantReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('reports/summary')
  @RequirePermissions('merchant:reports:read')
  @ApiOperation({ summary: 'Spend at this merchant, reversals, commission and settlement progress (?from=&to=&branchId=)' })
  summary(
    @CurrentActor() actor: ActorContext,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('branchId') branchId: string | undefined,
  ) {
    return this.reports.merchantReport(actor, parsePeriod(from, to), optionalUuid(branchId, 'branchId'));
  }

  @Get('reports/receipts')
  @RequirePermissions('merchant:reports:read')
  @ApiOperation({ summary: 'Receipts in the period (max 5000 rows)' })
  receipts(
    @CurrentActor() actor: ActorContext,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('branchId') branchId: string | undefined,
  ) {
    return this.reports.merchantReceipts(actor, parsePeriod(from, to), optionalUuid(branchId, 'branchId'));
  }

  @Get('reports/receipts.csv')
  @RequirePermissions('merchant:reports:read')
  @ApiOperation({ summary: 'CSV export of receipts (audit-logged)' })
  async receiptsCsv(
    @CurrentActor() actor: ActorContext,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('branchId') branchId: string | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.reports.merchantReceiptsCsv(
      actor,
      parsePeriod(from, to),
      optionalUuid(branchId, 'branchId'),
      readRequestMeta(request),
    );
    return sendCsv(reply, result);
  }

  @Get('settlements')
  @RequirePermissions('merchant:reports:read')
  @ApiOperation({ summary: 'Approved and settled payouts for this merchant' })
  settlements(@CurrentActor() actor: ActorContext) {
    return this.reports.merchantSettlements(actor);
  }
}
