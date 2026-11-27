import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@gifty/config';
import {
  approveApprovalSchema,
  createApprovalSchema,
  lookupCardSchema,
  rejectApprovalSchema,
  type ApprovalStatus,
  type ApproveApprovalBody,
  type CreateApprovalBody,
  type LookupCardBody,
  type OrderStatus,
  type RejectApprovalBody,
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
import { ApiException } from '../common/errors';
import { assertIdempotencyKey } from '../common/idempotent';
import { readIdempotencyKey, readRequestMeta } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod.pipe';
import { AdminReadService } from './admin-read.service';
import { ApprovalsService } from './approvals.service';

const APPROVAL_STATUSES: readonly (ApprovalStatus | 'all')[] = ['pending', 'approved', 'rejected', 'cancelled', 'all'];
const ORDER_STATUSES: readonly OrderStatus[] = ['pending_payment', 'paid', 'cancelled', 'expired', 'voided'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function optionalUuid(value: string | undefined, field: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (!UUID.test(value)) throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', `${field} must be a UUID`);
  return value;
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T | undefined, field: string) {
  if (value === undefined || value === '') return fallback;
  if (!(allowed as readonly string[]).includes(value)) {
    throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', `Unsupported ${field}`);
  }
  return value as T;
}

/**
 * Company-admin realm. Every route passes the IP allowlist, a company_admin session whose login
 * verified TOTP, and a per-route permission. Mutations are limited to maker-checker approvals.
 */
@ApiTags('admin')
@Controller('admin')
@UseGuards(AdminIpAllowlistGuard, RealmAuthGuard, RolesGuard)
@RequireRealm('company_admin')
@RequireTotp()
export class AdminController {
  constructor(
    private readonly read: AdminReadService,
    private readonly approvals: ApprovalsService,
  ) {}

  @Get('me')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'Signed-in company admin, role and permissions' })
  me(@CurrentActor() actor: ActorContext) {
    return this.read.profile(actor);
  }

  @Get('overview')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'Platform KPIs, outstanding liability and ledger health' })
  overview() {
    return this.read.overview();
  }

  @Get('customers')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'Recent customers (contact details masked); optional ?q= search' })
  customers(@CurrentActor() actor: ActorContext, @Query('q') q: string | undefined, @Req() request: AuthenticatedRequest) {
    return this.read.customers(actor, q, readRequestMeta(request));
  }

  @Get('cards')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'Recent cards (masked); optional ?ownerId=' })
  cards(@Query('ownerId') ownerId: string | undefined) {
    return this.read.cards(optionalUuid(ownerId, 'ownerId'));
  }

  @Post('cards/search')
  @HttpCode(200)
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'Find a card by its full code (rate-limited, audit-logged, masked result)' })
  search(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(lookupCardSchema)) body: LookupCardBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.read.searchCardByCode(actor, body.code, readRequestMeta(request));
  }

  @Get('cards/:id')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'Card detail: redeem, deductions, corrections, ledger lines and approvals' })
  card(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.read.cardDetail(actor, id, readRequestMeta(request));
  }

  @Get('orders')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'Recent orders; optional ?status= and ?customerId=' })
  orders(@Query('status') status: string | undefined, @Query('customerId') customerId: string | undefined) {
    return this.read.orders(
      oneOf(status, ORDER_STATUSES, undefined, 'status'),
      optionalUuid(customerId, 'customerId'),
    );
  }

  @Get('audit-logs')
  @RequirePermissions('admin:audit:read')
  @ApiOperation({ summary: 'Most recent audit log rows; optional ?action= prefix and ?targetId=' })
  auditLogs(
    @Query('action') action: string | undefined,
    @Query('targetId') targetId: string | undefined,
    @Query('limit') limit: string | undefined,
  ) {
    const parsed = Number.parseInt(limit ?? '100', 10);
    return this.read.auditLog({
      action: action && /^[a-z0-9_.]{1,64}$/.test(action) ? action : undefined,
      targetId: optionalUuid(targetId, 'targetId'),
      limit: Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), 200) : 100,
    });
  }

  @Get('approvals')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'Approval requests; ?status=pending|approved|rejected|cancelled|all, ?cardId=' })
  listApprovals(
    @CurrentActor() actor: ActorContext,
    @Query('status') status: string | undefined,
    @Query('cardId') cardId: string | undefined,
  ) {
    return this.approvals.list(
      actor,
      oneOf(status, APPROVAL_STATUSES, 'pending', 'status') ?? 'pending',
      optionalUuid(cardId, 'cardId'),
    );
  }

  @Get('approvals/:id')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'One approval request with before/after preview' })
  getApproval(@CurrentActor() actor: ActorContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.approvals.get(actor, id);
  }

  @Post('approvals')
  @HttpCode(201)
  @RequirePermissions('admin:approvals:request')
  @ApiOperation({ summary: 'Request a card correction (maker step; requires Idempotency-Key)' })
  createApproval(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(createApprovalSchema)) body: CreateApprovalBody,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.approvals.create(actor, body, key, readRequestMeta(request));
  }

  @Post('approvals/:id/approve')
  @HttpCode(200)
  @RequirePermissions('admin:approvals:decide')
  @ApiOperation({ summary: 'Approve and execute (checker step; different admin; requires Idempotency-Key)' })
  approve(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(approveApprovalSchema)) body: ApproveApprovalBody,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.approvals.approve(actor, id, body, key, readRequestMeta(request));
  }

  @Post('approvals/:id/reject')
  @HttpCode(200)
  @RequirePermissions('admin:approvals:decide')
  @ApiOperation({ summary: 'Reject a pending request (different admin, reason required)' })
  reject(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(rejectApprovalSchema)) body: RejectApprovalBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.approvals.reject(actor, id, body, readRequestMeta(request));
  }

  @Post('approvals/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('admin:approvals:request')
  @ApiOperation({ summary: 'Withdraw your own pending request' })
  cancel(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.approvals.cancel(actor, id, readRequestMeta(request));
  }
}
