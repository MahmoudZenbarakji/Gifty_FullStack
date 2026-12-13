import { Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@gifty/config';
import { CurrentActor, RequirePermissions, RequireRealm, type AuthenticatedRequest } from '../auth/auth.decorators';
import { RealmAuthGuard } from '../auth/realm-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { readRequestMeta } from '../common/request-context';
import { CardsService } from './cards.service';

@ApiTags('cards')
@Controller('cards')
@UseGuards(RealmAuthGuard, RolesGuard)
@RequireRealm('customer')
@RequirePermissions('customer:cards:read')
export class CardsController {
  constructor(private readonly cards: CardsService) {}

  @Get()
  @ApiOperation({ summary: 'My cards (masked codes, read-only balances)' })
  list(@CurrentActor() actor: ActorContext) {
    return this.cards.list(actor);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Card detail with ledger-derived history' })
  get(@CurrentActor() actor: ActorContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.get(actor, id);
  }

  @Post(':id/reveal')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Reveal the full card code (audit-logged, rate-limited)' })
  reveal(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.cards.reveal(actor, id, readRequestMeta(request));
  }

  @Post(':id/share')
  @HttpCode(200)
  @ApiOperation({ summary: 'Create or return a gift share link for this card' })
  share(@CurrentActor() actor: ActorContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.cards.ensureShareLink(actor, id);
  }
}
