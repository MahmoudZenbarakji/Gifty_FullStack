import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { createDatabase, type DatabaseHandle } from '@gifty/db';
import Redis from 'ioredis';
import { APP_CONFIG_TOKEN, loadAppConfig, type AppConfig } from '../config/app-config';

export const DATABASE_TOKEN = Symbol('DATABASE_HANDLE');
export const REDIS_TOKEN = Symbol('REDIS_CLIENT');

@Global()
@Module({
  providers: [
    {
      provide: APP_CONFIG_TOKEN,
      useFactory: (): AppConfig => loadAppConfig(),
    },
    {
      provide: DATABASE_TOKEN,
      inject: [APP_CONFIG_TOKEN],
      useFactory: (config: AppConfig): DatabaseHandle => createDatabase(config.env.DATABASE_URL),
    },
    {
      provide: REDIS_TOKEN,
      inject: [APP_CONFIG_TOKEN],
      useFactory: (config: AppConfig): Redis =>
        new Redis(config.env.REDIS_URL, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        }),
    },
  ],
  exports: [APP_CONFIG_TOKEN, DATABASE_TOKEN, REDIS_TOKEN],
})
export class InfraModule implements OnModuleDestroy {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.database.pool.end(), this.redis.quit()]);
  }
}
