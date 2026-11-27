import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@gifty/config';
import { lookupPaymentCodeSchema, type LookupPaymentCodeBody } from '@gifty/contracts';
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
import { PartnerCodesService } from './partner-codes.service';

@ApiTags('partner')
@Controller('partner')
@UseGuards(RealmAuthGuard, RolesGuard)
@RequireRealm('partner_staff')
@RequireTotp()
export class PartnerController {
  constructor(private readonly codes: PartnerCodesService) {}

  @Post('payment-codes/lookup')
  @HttpCode(200)
  @RequirePermissions('partner:codes:lookup')
  @ApiOperation({ summary: 'Look up a payment code (audit-logged; invalid attempts are limited)' })
  lookup(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(lookupPaymentCodeSchema)) body: LookupPaymentCodeBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.codes.lookup(actor, body.code, readRequestMeta(request));
  }

  @Post('payment-codes/:id/redeem')
  @HttpCode(200)
  @RequirePermissions('partner:codes:redeem')
  @ApiOperation({ summary: 'Redeem: confirm cash received (final, idempotent, requires Idempotency-Key)' })
  redeem(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const key = assertIdempotencyKey(readIdempotencyKey(request));
    return this.codes.redeem(actor, id, key, readRequestMeta(request));
  }

  @Get('redemptions')
  @RequirePermissions('partner:codes:redeem')
  @ApiOperation({ summary: 'Recent redemptions for the actor\'s shop (whole partner for partner admins)' })
  redemptions(@CurrentActor() actor: ActorContext) {
    return this.codes.listRedemptions(actor);
  }
}
