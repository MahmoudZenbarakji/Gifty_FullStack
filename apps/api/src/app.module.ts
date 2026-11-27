import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { CommerceModule } from './commerce/commerce.module';
import { CommonModule } from './common/common.module';
import { FoundationModule } from './foundation/foundation.module';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';
import { SmsModule } from './notifications/sms.module';

@Module({
  imports: [InfraModule, CommonModule, SmsModule, HealthModule, AuthModule, FoundationModule, CommerceModule, AdminModule],
})
export class AppModule {}
