import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AUTH_REALMS, realmRequiresTotp, type ActorContext } from '@gifty/config';
import { CurrentActor } from './auth.decorators';
import { RealmAuthGuard } from './realm-auth.guard';

interface OtpRequestBody {
  readonly channel: 'sms' | 'email';
  readonly destination: string;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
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
  @ApiOperation({ summary: 'Inspect authenticated ActorContext (Phase 1 auth skeleton)' })
  me(@CurrentActor() actor: ActorContext) {
    return { actor };
  }

  @Post('otp/request')
  @ApiOperation({
    summary: 'Stubbed OTP request endpoint (SMS/email providers not configured in Phase 1)',
  })
  requestOtp(@Body() body: OtpRequestBody) {
    return {
      status: 'stubbed',
      channel: body?.channel ?? 'sms',
      deliveryMode: 'stub',
      message: 'Live SMS/email providers are not configured yet; OTP delivery is stubbed.',
    };
  }
}
