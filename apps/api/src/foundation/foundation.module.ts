import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { StubPaymentProvider } from '../payments/stub-payment.provider';
import { FoundationController } from './foundation.controller';
import { IdempotencyHeaderInterceptor } from './idempotency.interceptor';

@Module({
  imports: [AuthModule],
  controllers: [FoundationController],
  providers: [StubPaymentProvider, IdempotencyHeaderInterceptor],
  exports: [StubPaymentProvider, IdempotencyHeaderInterceptor],
})
export class FoundationModule {}
