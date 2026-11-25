import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { FoundationModule } from './foundation/foundation.module';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';

@Module({
  imports: [InfraModule, HealthModule, AuthModule, FoundationModule],
})
export class AppModule {}
