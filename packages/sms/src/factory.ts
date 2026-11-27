import type { SmsConfig } from './config';
import { HttpSmsProvider, type FetchLike } from './http-provider';
import { StubSmsProvider } from './stub-provider';
import { silentSmsLogger, type SmsLogger, type SmsProvider } from './types';

export interface CreateSmsProviderOptions {
  readonly logger?: SmsLogger;
  readonly fetch?: FetchLike;
}

/** Picks the provider from SMS_PROVIDER: `stub` (default, nothing is sent) or `http`. */
export function createSmsProvider(config: SmsConfig, options: CreateSmsProviderOptions = {}): SmsProvider {
  const logger = options.logger ?? silentSmsLogger;
  if (config.provider === 'http') {
    if (!config.http) {
      throw new Error('SMS_PROVIDER=http requires the SMS_HTTP_* settings');
    }
    return new HttpSmsProvider({
      config: config.http,
      ...(config.senderId ? { senderId: config.senderId } : {}),
      otpTemplates: config.otpTemplates,
      defaultLocale: config.defaultLocale,
      logger,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }
  return new StubSmsProvider(logger);
}
