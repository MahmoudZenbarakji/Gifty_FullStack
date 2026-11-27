import { Controller, Headers, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiException } from '../common/errors';
import { readRequestMeta } from '../common/request-context';
import type { AuthenticatedRequest } from '../auth/auth.decorators';
import { PaymentWebhookService } from './payment-webhook.service';
import { StubPaymentProvider } from './stub-payment.provider';

interface RawBodyRequest extends AuthenticatedRequest {
  rawBody?: Buffer | string;
}

@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly webhooks: PaymentWebhookService,
    private readonly provider: StubPaymentProvider,
  ) {}

  @Post('webhooks/stub')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Payment provider webhook (HMAC-signed, deduplicated by event id)' })
  async stubWebhook(
    @Req() request: RawBodyRequest,
    @Headers('x-gifty-signature') signature: string | undefined,
  ) {
    const raw = request.rawBody;
    if (raw === undefined) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_WEBHOOK', 'Missing request body');
    }
    const rawBody = typeof raw === 'string' ? raw : raw.toString('utf8');
    return this.webhooks.ingest(this.provider.name, rawBody, signature, readRequestMeta(request));
  }
}
