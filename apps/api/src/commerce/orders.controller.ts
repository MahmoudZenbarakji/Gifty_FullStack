import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@gifty/config';
import {
  createOrderSchema,
  payOnlineSchema,
  stubPaymentOutcomeSchema,
  type CreateOrderBody,
  type PayOnlineBody,
  type StubPaymentOutcomeBody,
} from '@gifty/contracts';
import { CurrentActor, RequirePermissions, RequireRealm, type AuthenticatedRequest } from '../auth/auth.decorators';
import { RealmAuthGuard } from '../auth/realm-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { ApiException } from '../common/errors';
import { assertIdempotencyKey } from '../common/idempotent';
import { readIdempotencyKey, readRequestMeta } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod.pipe';
import { StubPaymentProvider } from '../payments/stub-payment.provider';
import { OrdersService } from './orders.service';

@ApiTags('orders')
@Controller('orders')
@UseGuards(RealmAuthGuard, RolesGuard)
@RequireRealm('customer')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly provider: StubPaymentProvider,
  ) {}

  @Get()
  @RequirePermissions('customer:orders:read')
  @ApiOperation({ summary: 'Order history of the signed-in customer' })
  list(@CurrentActor() actor: ActorContext) {
    return this.orders.list(actor);
  }

  @Get(':id')
  @RequirePermissions('customer:orders:read')
  get(@CurrentActor() actor: ActorContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.get(actor, id);
  }

  @Post()
  @HttpCode(201)
  @RequirePermissions('customer:orders:create')
  @ApiOperation({ summary: 'Create an order (requires Idempotency-Key)' })
  create(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(createOrderSchema)) body: CreateOrderBody,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.orders.create(actor, body, key, readRequestMeta(request));
  }

  @Post(':id/pay/online')
  @HttpCode(200)
  @RequirePermissions('customer:orders:create')
  @ApiOperation({ summary: 'Start an online card/wallet payment (stub provider in the pilot)' })
  payOnline(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(payOnlineSchema)) body: PayOnlineBody,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.orders.payOnline(actor, id, body, key);
  }

  @Post(':id/pay/online/simulate')
  @HttpCode(200)
  @RequirePermissions('customer:orders:create')
  @ApiOperation({ summary: 'Stub provider only: simulate the PSP confirming or failing the payment' })
  simulate(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(stubPaymentOutcomeSchema)) body: StubPaymentOutcomeBody,
    @Req() request: AuthenticatedRequest,
  ) {
    if (this.provider.mode !== 'stub') {
      throw new ApiException(404, 'NOT_FOUND', 'Not found');
    }
    return this.orders.simulateOnlinePayment(actor, id, body, readRequestMeta(request));
  }

  @Post(':id/pay/partner-cash')
  @HttpCode(200)
  @RequirePermissions('customer:orders:create')
  @ApiOperation({ summary: 'Choose "pay at a partner shop": creates the payment code (requires Idempotency-Key)' })
  payAtPartner(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.orders.payAtPartner(actor, id, key);
  }
}
