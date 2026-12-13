import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@gifty/config';
import {
  createMerchantProductSchema,
  deductCardSchema,
  issueExceptionCardSchema,
  lookupCardSchema,
  updateMerchantProductSchema,
  type CreateMerchantProductBody,
  type DeductCardBody,
  type IssueExceptionCardBody,
  type LookupCardBody,
  type UpdateMerchantProductBody,
} from '@gifty/contracts';
import {
  CurrentActor,
  RequirePermissions,
  RequireRealm,
  RequireTotp,
  type AuthenticatedRequest,
} from '../auth/auth.decorators';
import { RealmAuthGuard } from '../auth/realm-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { assertIdempotencyKey } from '../common/idempotent';
import { readIdempotencyKey, readRequestMeta } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod.pipe';
import { MerchantCardsService } from './merchant-cards.service';
import { MerchantProductsService } from './merchant-products.service';

@ApiTags('merchant')
@Controller('merchant')
@UseGuards(RealmAuthGuard, RolesGuard)
@RequireRealm('merchant_staff')
@RequireTotp()
export class MerchantController {
  constructor(
    private readonly cards: MerchantCardsService,
    private readonly products: MerchantProductsService,
  ) {}

  @Get('me')
  @RequirePermissions('merchant:cards:lookup')
  @ApiOperation({ summary: 'Merchant, branch and role of the signed-in staff member' })
  me(@CurrentActor() actor: ActorContext) {
    return this.cards.profile(actor);
  }

  @Get('branches')
  @RequirePermissions('merchant:cards:lookup')
  @ApiOperation({ summary: 'Active branches the staff member can deduct for' })
  branches(@CurrentActor() actor: ActorContext) {
    return this.cards.branches(actor);
  }

  @Get('products')
  @RequirePermissions('merchant:cards:lookup')
  @ApiOperation({
    summary: 'List sellable product templates for this merchant (category auto-attached from onboarding)',
  })
  listProducts(@CurrentActor() actor: ActorContext) {
    return this.products.list(actor);
  }

  @Post('products')
  @HttpCode(201)
  @RequirePermissions('merchant:products:manage')
  @ApiOperation({ summary: 'Create a sellable product template under this merchant (no category picker)' })
  createProduct(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(createMerchantProductSchema)) body: CreateMerchantProductBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.products.create(actor, body, readRequestMeta(request));
  }

  @Patch('products/:id')
  @RequirePermissions('merchant:products:manage')
  @ApiOperation({ summary: 'Update a sellable product template (amounts, status, copy)' })
  updateProduct(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateMerchantProductSchema)) body: UpdateMerchantProductBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.products.update(actor, id, body, readRequestMeta(request));
  }

  @Post('cards/exception-issue')
  @HttpCode(201)
  @RequirePermissions('merchant:cards:issue_exception')
  @ApiOperation({
    summary:
      'Logged one-off exception card issue (compensation / in-store gift); amount must match a product template; category auto-bound',
  })
  issueException(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(issueExceptionCardSchema)) body: IssueExceptionCardBody,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.products.issueException(actor, body, key, readRequestMeta(request));
  }

  @Post('cards/lookup')
  @HttpCode(200)
  @RequirePermissions('merchant:cards:lookup')
  @ApiOperation({ summary: 'Look up a gift card by code (own-merchant cards only; audit-logged)' })
  lookup(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(lookupCardSchema)) body: LookupCardBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.cards.lookup(actor, body.code, readRequestMeta(request));
  }

  @Post('cards/:id/deduct')
  @HttpCode(200)
  @RequirePermissions('merchant:cards:deduct')
  @ApiOperation({ summary: 'Deduct part or all of a card balance (requires Idempotency-Key)' })
  deduct(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(deductCardSchema)) body: DeductCardBody,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.cards.deduct(actor, id, body, key, readRequestMeta(request));
  }

  @Get('deductions')
  @RequirePermissions('merchant:cards:deduct')
  @ApiOperation({ summary: "Recent deductions for the staff member's branch (whole merchant for admins)" })
  list(@CurrentActor() actor: ActorContext) {
    return this.cards.list(actor);
  }

  @Get('deductions/:id')
  @RequirePermissions('merchant:cards:deduct')
  @ApiOperation({ summary: 'Receipt of one deduction' })
  receipt(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.cards.getReceipt(actor, id, readRequestMeta(request));
  }
}
