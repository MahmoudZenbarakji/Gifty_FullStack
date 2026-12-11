import { maskMsisdn } from './phone';
import { silentSmsLogger, type OtpSms, type SmsLogger, type SmsProvider, type SmsSendResult, type TransactionalSms } from './types';

/**
 * Local / CI / pre-marketing provider: nothing leaves the process. It logs a masked destination and
 * never the code or the message text. Test environments read the code from the API response
 * (auto for local/testing stub, or OTP_EXPOSE_DEV_CODE), not from logs.
 */
export class StubSmsProvider implements SmsProvider {
  readonly name = 'stub';
  readonly mode = 'stub' as const;

  constructor(private readonly logger: SmsLogger = silentSmsLogger) {}

  async sendOtp(message: OtpSms): Promise<SmsSendResult> {
    this.logger.info({ provider: this.name, to: maskMsisdn(message.to), kind: 'otp' }, 'SMS stubbed (not sent)');
    return { provider: this.name, mode: this.mode };
  }

  async sendTransactional(message: TransactionalSms): Promise<SmsSendResult> {
    this.logger.info(
      { provider: this.name, to: maskMsisdn(message.to), kind: 'transactional' },
      'SMS stubbed (not sent)',
    );
    return { provider: this.name, mode: this.mode };
  }
}

/** In-memory provider for tests: records everything it is asked to send. */
export class MemorySmsProvider implements SmsProvider {
  readonly name = 'memory';
  readonly mode = 'live' as const;
  readonly sent: Array<{ kind: 'otp' | 'transactional'; to: string; text: string }> = [];
  failNext: Error | null = null;

  constructor(private readonly renderOtp: (message: OtpSms) => string = (m) => m.code) {}

  async sendOtp(message: OtpSms): Promise<SmsSendResult> {
    this.throwIfFailing();
    this.sent.push({ kind: 'otp', to: message.to, text: this.renderOtp(message) });
    return { provider: this.name, mode: this.mode };
  }

  async sendTransactional(message: TransactionalSms): Promise<SmsSendResult> {
    this.throwIfFailing();
    this.sent.push({ kind: 'transactional', to: message.to, text: message.text });
    return { provider: this.name, mode: this.mode };
  }

  private throwIfFailing(): void {
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      throw error;
    }
  }
}
