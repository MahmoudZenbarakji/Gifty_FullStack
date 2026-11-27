import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CardIssuanceService } from '../cards/card-issuance.service';
import { CardsController } from '../cards/cards.controller';
import { CardsService } from '../cards/cards.service';
import { LiveEventsService } from '../live/live-events.service';
import { LiveController } from '../live/live.controller';
import { PartnerController } from '../partner/partner.controller';
import { PartnerCodesService } from '../partner/partner-codes.service';
import { PaymentWebhookService } from '../payments/payment-webhook.service';
import { PaymentsController } from '../payments/payments.controller';
import { StubPaymentProvider } from '../payments/stub-payment.provider';
import { CatalogController } from './catalog.controller';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [AuthModule],
  controllers: [
    CatalogController,
    OrdersController,
    LiveController,
    CardsController,
    PartnerController,
    PaymentsController,
  ],
  providers: [
    StubPaymentProvider,
    CardIssuanceService,
    PaymentWebhookService,
    OrdersService,
    CardsService,
    PartnerCodesService,
    LiveEventsService,
  ],
  exports: [StubPaymentProvider],
})
export class CommerceModule {}
