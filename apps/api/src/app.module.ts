import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { CommerceModule } from './commerce/commerce.module';
import { CommonModule } from './common/common.module';
import { FoundationModule } from './foundation/foundation.module';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';

@Module({
  imports: [InfraModule, CommonModule, HealthModule, AuthModule, FoundationModule, CommerceModule],
})
export class AppModule {}
