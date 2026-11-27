import { Module } from '@nestjs/common';
import { OTP_DELIVERY_TOKEN, StubOtpDelivery } from '../notifications/otp-delivery';
import { AdminIpAllowlistGuard } from './admin-ip-allowlist.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RealmAuthGuard } from './realm-auth.guard';
import { RolesGuard } from './roles.guard';
import { SessionService } from './session.service';

@Module({
  controllers: [AuthController],
  providers: [
    RealmAuthGuard,
    RolesGuard,
    AdminIpAllowlistGuard,
    SessionService,
    AuthService,
    { provide: OTP_DELIVERY_TOKEN, useClass: StubOtpDelivery },
  ],
  exports: [RealmAuthGuard, RolesGuard, AdminIpAllowlistGuard, SessionService],
})
export class AuthModule {}
