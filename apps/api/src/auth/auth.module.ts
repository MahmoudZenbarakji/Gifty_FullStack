import { Module } from '@nestjs/common';
import { AdminIpAllowlistGuard } from './admin-ip-allowlist.guard';
import { AuthController } from './auth.controller';
import { RealmAuthGuard } from './realm-auth.guard';
import { RolesGuard } from './roles.guard';

@Module({
  controllers: [AuthController],
  providers: [RealmAuthGuard, RolesGuard, AdminIpAllowlistGuard],
  exports: [RealmAuthGuard, RolesGuard, AdminIpAllowlistGuard],
})
export class AuthModule {}
