import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AuditService } from './audit.service';
import { RateLimiter } from './rate-limiter';
import { SchemaDriftExceptionFilter } from './schema-drift.filter';

@Global()
@Module({
  providers: [
    RateLimiter,
    AuditService,
    { provide: APP_FILTER, useClass: SchemaDriftExceptionFilter },
  ],
  exports: [RateLimiter, AuditService],
})
export class CommonModule {}
