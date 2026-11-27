import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import type { ActorContext } from '@gifty/config';
import {
  approveSettlementSchema,
  markSettlementSettledSchema,
  previewSettlementSchema,
  proposeSettlementSchema,
  rejectSettlementSchema,
  SETTLEMENT_KINDS,
  SETTLEMENT_STATUSES,
  type ApproveSettlementBody,
  type MarkSettlementSettledBody,
  type PreviewSettlementQuery,
  type ProposeSettlementBody,
  type RejectSettlementBody,
} from '@gifty/contracts';
import { AdminIpAllowlistGuard } from '../auth/admin-ip-allowlist.guard';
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
import { assertIdempotencyKey } from '../common/idempotent';
import { readIdempotencyKey, readRequestMeta } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod.pipe';
import { parsePeriod } from '../reports/report-period';
import { ReportsService } from '../reports/reports.service';
import { SettlementsService } from '../settlements/settlements.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], field: string): T | undefined {
  if (value === undefined || value === '') return undefined;
  if (!(allowed as readonly string[]).includes(value)) {
    throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', `Unsupported ${field}`);
  }
  return value as T;
}

/**
 * Settlement reports and the maker-checker settlement workflow (company-admin realm). The requester
 * cannot approve or reject their own settlement; marking it settled needs a separate permission.
 */
@ApiTags('admin')
@Controller('admin')
@UseGuards(AdminIpAllowlistGuard, RealmAuthGuard, RolesGuard)
@RequireRealm('company_admin')
@RequireTotp()
export class AdminSettlementsController {
  constructor(
    private readonly settlements: SettlementsService,
    private readonly reports: ReportsService,
  ) {}

  @Get('reports/settlements')
  @RequirePermissions('admin:settlements:read')
  @ApiOperation({ summary: 'Redeem and deduction volume per partner/merchant with settlement progress (?from=&to=)' })
  report(@Query('from') from: string | undefined, @Query('to') to: string | undefined) {
    return this.reports.adminReport(parsePeriod(from, to));
  }

  @Get('reports/settlements.csv')
  @RequirePermissions('admin:settlements:read')
  @ApiOperation({ summary: 'CSV export of the settlements report (audit-logged)' })
  async reportCsv(
    @CurrentActor() actor: ActorContext,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.reports.adminReportCsv(actor, parsePeriod(from, to), readRequestMeta(request));
    return sendCsv(reply, result);
  }

  @Get('settlements')
  @RequirePermissions('admin:settlements:read')
  @ApiOperation({ summary: 'Settlements; optional ?status=, ?kind=, ?subjectId=' })
  list(
    @CurrentActor() actor: ActorContext,
    @Query('status') status: string | undefined,
    @Query('kind') kind: string | undefined,
    @Query('subjectId') subjectId: string | undefined,
  ) {
    if (subjectId && !UUID.test(subjectId)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'subjectId must be a UUID');
    }
    return this.settlements.list(actor, {
      status: oneOf(status, SETTLEMENT_STATUSES, 'status'),
      kind: oneOf(kind, SETTLEMENT_KINDS, 'kind'),
      subjectId: subjectId || undefined,
    });
  }

  @Get('settlements/preview')
  @RequirePermissions('admin:settlements:read')
  @ApiOperation({ summary: 'What a settlement over the period would contain, amounts and ledger lines' })
  preview(
    @CurrentActor() actor: ActorContext,
    @Query(new ZodValidationPipe(previewSettlementSchema)) query: PreviewSettlementQuery,
  ) {
    return this.settlements.preview(actor, query);
  }

  @Get('settlements/:id')
  @RequirePermissions('admin:settlements:read')
  @ApiOperation({ summary: 'One settlement with its items and ledger lines' })
  get(@CurrentActor() actor: ActorContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.settlements.get(actor, id);
  }

  @Get('settlements/:id/items.csv')
  @RequirePermissions('admin:settlements:read')
  @ApiOperation({ summary: 'CSV of the frozen items in a settlement (audit-logged)' })
  async itemsCsv(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return sendCsv(reply, await this.settlements.itemsCsv(actor, id, readRequestMeta(request)));
  }

  @Post('settlements')
  @HttpCode(200)
  @RequirePermissions('admin:settlements:request')
  @ApiOperation({ summary: 'Propose a settlement (maker step; freezes nothing until approved; requires Idempotency-Key)' })
  propose(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(proposeSettlementSchema)) body: ProposeSettlementBody,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.settlements.propose(actor, body, key, readRequestMeta(request));
  }

  @Post('settlements/:id/approve')
  @HttpCode(200)
  @RequirePermissions('admin:settlements:decide')
  @ApiOperation({ summary: 'Approve and post the ledger entries (checker step; different admin; requires Idempotency-Key)' })
  approve(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(approveSettlementSchema)) body: ApproveSettlementBody,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.settlements.approve(actor, id, body, key, readRequestMeta(request));
  }

  @Post('settlements/:id/mark-settled')
  @HttpCode(200)
  @RequirePermissions('admin:settlements:manage')
  @ApiOperation({ summary: 'Record that the cash moved and post the settlement ledger entries (requires Idempotency-Key)' })
  markSettled(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(markSettlementSettledSchema)) body: MarkSettlementSettledBody,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.settlements.markSettled(actor, id, body, key, readRequestMeta(request));
  }

  @Post('settlements/:id/reject')
  @HttpCode(200)
  @RequirePermissions('admin:settlements:decide')
  @ApiOperation({ summary: 'Reject a proposed settlement (different admin, reason required)' })
  reject(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(rejectSettlementSchema)) body: RejectSettlementBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.settlements.reject(actor, id, body, readRequestMeta(request));
  }

  @Post('settlements/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('admin:settlements:request')
  @ApiOperation({ summary: 'Withdraw your own proposed settlement' })
  cancel(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.settlements.cancel(actor, id, readRequestMeta(request));
  }
}
