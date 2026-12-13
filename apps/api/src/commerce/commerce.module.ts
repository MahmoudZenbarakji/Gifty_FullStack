import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CardIssuanceService } from '../cards/card-issuance.service';
import { CardsController } from '../cards/cards.controller';
import { CardsService } from '../cards/cards.service';
import { GiftsController } from '../cards/gifts.controller';
import { LiveEventsService } from '../live/live-events.service';
import { LiveController } from '../live/live.controller';
import { MerchantController } from '../merchant/merchant.controller';
import { MerchantCardsService } from '../merchant/merchant-cards.service';
import { MerchantProductsService } from '../merchant/merchant-products.service';
import { PartnerController } from '../partner/partner.controller';
import { PartnerCodesService } from '../partner/partner-codes.service';
import { PaymentWebhookService } from '../payments/payment-webhook.service';
import { PaymentsController } from '../payments/payments.controller';
import { MerchantReportsController, PartnerReportsController } from '../reports/tenant-reports.controllers';
import { ReportsService } from '../reports/reports.service';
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
    GiftsController,
    PartnerController,
    MerchantController,
    PartnerReportsController,
    MerchantReportsController,
    PaymentsController,
  ],
  providers: [
    StubPaymentProvider,
    CardIssuanceService,
    PaymentWebhookService,
    OrdersService,
    CardsService,
    PartnerCodesService,
    MerchantCardsService,
    MerchantProductsService,
    LiveEventsService,
    ReportsService,
  ],
  exports: [StubPaymentProvider],
})
export class CommerceModule {}
