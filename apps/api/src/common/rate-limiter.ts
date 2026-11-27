import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS_TOKEN } from '../infra/infra.module';
import { ApiException } from './errors';

export interface RateLimitRule {
  readonly key: string;
  readonly limit: number;
  readonly windowSeconds: number;
}

/**
 * Fixed-window Redis counters. If Redis is unreachable the limiter fails open (and logs): login
 * flows additionally rely on database-enforced OTP attempt counters, and availability of the
 * purchase flow must not hinge on the cache.
 */
@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);

  constructor(@Inject(REDIS_TOKEN) private readonly redis: Redis) {}

  private async ensureConnected(): Promise<void> {
    if (this.redis.status === 'wait') {
      await this.redis.connect();
    }
  }

  /** Counts one hit and throws 429 once the window's limit is exceeded. */
  async hit(rule: RateLimitRule): Promise<void> {
    try {
      await this.ensureConnected();
      const redisKey = `gifty:rl:${rule.key}`;
      const count = await this.redis.incr(redisKey);
      if (count === 1) {
        await this.redis.expire(redisKey, rule.windowSeconds);
      }
      if (count > rule.limit) {
        const ttl = await this.redis.ttl(redisKey);
        throw new ApiException(
          HttpStatus.TOO_MANY_REQUESTS,
          'RATE_LIMITED',
          `Too many attempts. Try again in ${Math.max(ttl, 1)} seconds.`,
        );
      }
    } catch (error) {
      if (error instanceof ApiException) {
        throw error;
      }
      this.logger.warn(`Rate limiter unavailable, failing open: ${(error as Error).message}`);
    }
  }

  /** True when `limit` hits have already been recorded in the window (does not count). */
  async isBlocked(key: string, limit: number): Promise<boolean> {
    try {
      await this.ensureConnected();
      const value = await this.redis.get(`gifty:rl:${key}`);
      return value !== null && Number(value) >= limit;
    } catch (error) {
      this.logger.warn(`Rate limiter unavailable, failing open: ${(error as Error).message}`);
      return false;
    }
  }

  async record(key: string, windowSeconds: number): Promise<number> {
    try {
      await this.ensureConnected();
      const redisKey = `gifty:rl:${key}`;
      const count = await this.redis.incr(redisKey);
      if (count === 1) {
        await this.redis.expire(redisKey, windowSeconds);
      }
      return count;
    } catch (error) {
      this.logger.warn(`Rate limiter unavailable, failing open: ${(error as Error).message}`);
      return 0;
    }
  }

  /** Atomically claims `key` for `ttlSeconds`; false when it was already claimed (replay guard). */
  async once(key: string, ttlSeconds: number): Promise<boolean> {
    try {
      await this.ensureConnected();
      const result = await this.redis.set(`gifty:once:${key}`, '1', 'EX', ttlSeconds, 'NX');
      return result === 'OK';
    } catch (error) {
      this.logger.warn(`Replay guard unavailable, failing open: ${(error as Error).message}`);
      return true;
    }
  }

  /** Releases a claim made with `once` (e.g. when the guarded action failed and may be retried). */
  async release(key: string): Promise<void> {
    try {
      await this.ensureConnected();
      await this.redis.del(`gifty:once:${key}`);
    } catch {
      /* best effort */
    }
  }

  async reset(key: string): Promise<void> {
    try {
      await this.ensureConnected();
      await this.redis.del(`gifty:rl:${key}`);
    } catch {
      /* best effort */
    }
  }
}
