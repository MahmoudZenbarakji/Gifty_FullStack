import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { RateLimiter } from './rate-limiter';

@Global()
@Module({
  providers: [RateLimiter, AuditService],
  exports: [RateLimiter, AuditService],
})
export class CommonModule {}
