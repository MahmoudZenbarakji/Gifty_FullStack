import { Injectable, Logger } from '@nestjs/common';
import type { ContactChannel } from '@gifty/domain';
import { maskDestination } from '@gifty/domain';

export interface OtpDelivery {
  readonly mode: 'stub' | 'live';
  deliver(channel: ContactChannel, destination: string, code: string): Promise<void>;
}

export const OTP_DELIVERY_TOKEN = Symbol('OTP_DELIVERY');

/**
 * No SMS/email provider is configured for the pilot. The stub never logs the code; in local/test
 * environments the API returns it in the response (OTP_EXPOSE_DEV_CODE) instead.
 */
@Injectable()
export class StubOtpDelivery implements OtpDelivery {
  readonly mode = 'stub' as const;
  private readonly logger = new Logger('OtpDelivery');

  async deliver(channel: ContactChannel, destination: string): Promise<void> {
    this.logger.log(`OTP delivery stubbed (${channel} -> ${maskDestination(destination)})`);
  }
}
