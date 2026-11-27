import { Global, Logger, Module } from '@nestjs/common';
import { createSmsProvider, type SmsLogger, type SmsProvider } from '@gifty/sms';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';

export const SMS_PROVIDER_TOKEN = Symbol('SMS_PROVIDER');

function nestSmsLogger(): SmsLogger {
  const logger = new Logger('Sms');
  const format = (obj: Record<string, unknown>, msg: string) => `${msg} ${JSON.stringify(obj)}`;
  return {
    info: (obj, msg) => logger.log(format(obj, msg)),
    warn: (obj, msg) => logger.warn(format(obj, msg)),
    error: (obj, msg) => logger.error(format(obj, msg)),
  };
}

@Global()
@Module({
  providers: [
    {
      provide: SMS_PROVIDER_TOKEN,
      inject: [APP_CONFIG_TOKEN],
      useFactory: (config: AppConfig): SmsProvider => {
        const logger = nestSmsLogger();
        const provider = createSmsProvider(config.sms, { logger });
        if (provider.mode === 'stub' && config.env.APP_ENV === 'production') {
          logger.warn(
            {},
            'SMS_PROVIDER=stub in production: customers cannot receive login codes. Configure SMS_PROVIDER=http (docs/sms.md).',
          );
        }
        return provider;
      },
    },
  ],
  exports: [SMS_PROVIDER_TOKEN],
})
export class SmsModule {}
