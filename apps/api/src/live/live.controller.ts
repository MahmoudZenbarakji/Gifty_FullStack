import { Controller, Param, ParseUUIDPipe, Sse, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@gifty/config';
import type { OrderLiveEventDto } from '@gifty/contracts';
import { CurrentActor, RequirePermissions, RequireRealm } from '../auth/auth.decorators';
import { RealmAuthGuard } from '../auth/realm-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { OrdersService } from '../commerce/orders.service';
import { LiveEventsService } from './live-events.service';

@ApiTags('orders')
@Controller('orders')
@UseGuards(RealmAuthGuard, RolesGuard)
@RequireRealm('customer')
export class LiveController {
  constructor(
    private readonly orders: OrdersService,
    private readonly live: LiveEventsService,
  ) {}

  @Sse(':id/events')
  @RequirePermissions('customer:orders:read')
  @ApiOperation({ summary: 'Server-Sent Events stream of status changes for one order (snapshot first)' })
  async events(@CurrentActor() actor: ActorContext, @Param('id', ParseUUIDPipe) id: string) {
    const order = await this.orders.get(actor, id);
    const snapshot: OrderLiveEventDto = {
      type: 'snapshot',
      orderId: order.id,
      status: order.status,
      cardId: order.cardId,
    };
    return this.live.stream(actor.actorId, id, snapshot);
  }
}
