import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { checkDatabaseHealth, type DatabaseHandle } from '@gifty/db';
import type Redis from 'ioredis';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { DATABASE_TOKEN, REDIS_TOKEN } from '../infra/infra.module';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(REDIS_TOKEN) private readonly redis: Redis,
  ) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness probe' })
  live() {
    return {
      status: 'ok',
      service: 'gifty-api',
      appEnv: this.config.env.APP_ENV,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe checking PostgreSQL and Redis connectivity' })
  async ready() {
    const [pgHealthy, redisHealthy] = await Promise.all([
      checkDatabaseHealth(this.database.pool),
      this.checkRedisHealth(),
    ]);

    const checks = {
      postgres: pgHealthy ? 'up' : 'down',
      redis: redisHealthy ? 'up' : 'down',
    } as const;

    if (!pgHealthy || !redisHealthy) {
      throw new ServiceUnavailableException({
        status: 'degraded',
        checks,
        timestamp: new Date().toISOString(),
      });
    }

    return {
      status: 'ready',
      checks,
      timestamp: new Date().toISOString(),
    };
  }

  private async checkRedisHealth(): Promise<boolean> {
    try {
      if (this.redis.status === 'wait') {
        await this.redis.connect();
      }
      const pong = await this.redis.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }
}
