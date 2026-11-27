import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_REALMS, realmRequiresTotp, type ActorContext } from '@gifty/config';
import {
  adminLoginSchema,
  merchantLoginSchema,
  partnerLoginSchema,
  requestOtpSchema,
  verifyOtpSchema,
  type AdminLoginBody,
  type MerchantLoginBody,
  type PartnerLoginBody,
  type RequestOtpBody,
  type VerifyOtpBody,
} from '@gifty/contracts';
import { ZodValidationPipe } from '../common/zod.pipe';
import { readRequestMeta } from '../common/request-context';
import { AdminIpAllowlistGuard } from './admin-ip-allowlist.guard';
import { type AuthenticatedRequest, CurrentActor } from './auth.decorators';
import { AuthService } from './auth.service';
import { RealmAuthGuard } from './realm-auth.guard';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('realms')
  @ApiOperation({ summary: 'List isolated auth realms and security requirements' })
  listRealms() {
    return {
      realms: AUTH_REALMS.map((realm) => ({
        realm,
        totpMandatory: realmRequiresTotp(realm),
        ipAllowlistRequired: realm === 'company_admin',
      })),
    };
  }

  @Get('me')
  @UseGuards(RealmAuthGuard)
  @ApiOperation({ summary: 'Inspect the authenticated ActorContext' })
  me(@CurrentActor() actor: ActorContext) {
    return { actor };
  }

  @Post('otp/request')
  @HttpCode(200)
  @ApiOperation({ summary: 'Request a customer OTP by SMS (provider chosen with SMS_PROVIDER; stub unless configured)' })
  requestOtp(
    @Body(new ZodValidationPipe(requestOtpSchema)) body: RequestOtpBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.auth.requestOtp(body, readRequestMeta(request));
  }

  @Post('otp/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verify a customer OTP; signs the customer up on first use and returns a session' })
  verifyOtp(
    @Body(new ZodValidationPipe(verifyOtpSchema)) body: VerifyOtpBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.auth.verifyOtp(body, readRequestMeta(request));
  }

  @Post('partner/login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Partner staff login: password + mandatory TOTP' })
  partnerLogin(
    @Body(new ZodValidationPipe(partnerLoginSchema)) body: PartnerLoginBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.auth.partnerLogin(body, readRequestMeta(request));
  }

  @Post('merchant/login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Merchant staff login: password + mandatory TOTP (branch-scoped roles)' })
  merchantLogin(
    @Body(new ZodValidationPipe(merchantLoginSchema)) body: MerchantLoginBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.auth.merchantLogin(body, readRequestMeta(request));
  }

  @Post('admin/login')
  @HttpCode(200)
  @UseGuards(AdminIpAllowlistGuard)
  @ApiOperation({ summary: 'Company admin login: allowlisted IP + password + mandatory TOTP' })
  adminLogin(
    @Body(new ZodValidationPipe(adminLoginSchema)) body: AdminLoginBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.auth.adminLogin(body, readRequestMeta(request));
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(RealmAuthGuard)
  @ApiOperation({ summary: 'Revoke the current session' })
  async logout(@Req() request: AuthenticatedRequest): Promise<void> {
    if (request.sessionToken) {
      await this.auth.logout(request.sessionToken);
    }
  }
}
