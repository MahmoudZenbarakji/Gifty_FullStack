import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@gifty/config';
import {
  createAdminPartnerSchema,
  createMerchantStaffSchema,
  createPartnerStaffSchema,
  resetStaffCredentialsSchema,
  updateAdminPartnerSchema,
  updateStaffStatusSchema,
  type CreateAdminPartnerBody,
  type CreateMerchantStaffBody,
  type CreatePartnerStaffBody,
  type ResetStaffCredentialsBody,
  type UpdateAdminPartnerBody,
  type UpdateStaffStatusBody,
} from '@gifty/contracts';
import { AdminIpAllowlistGuard } from '../auth/admin-ip-allowlist.guard';
import {
  CurrentActor,
  RequirePermissions,
  RequireRealm,
  RequireTotp,
  type AuthenticatedRequest,
} from '../auth/auth.decorators';
import { RealmAuthGuard } from '../auth/realm-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { readRequestMeta } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod.pipe';
import { AdminPartnersService } from './admin-partners.service';
import { AdminStaffService } from './admin-staff.service';

@ApiTags('admin')
@Controller('admin')
@UseGuards(AdminIpAllowlistGuard, RealmAuthGuard, RolesGuard)
@RequireRealm('company_admin')
@RequireTotp()
export class AdminOnboardingController {
  constructor(
    private readonly partners: AdminPartnersService,
    private readonly staff: AdminStaffService,
  ) {}

  @Get('partners')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'List partner organizations' })
  listPartners() {
    return this.partners.listPartners();
  }

  @Get('partners/:id')
  @RequirePermissions('admin:dashboard:read')
  @ApiOperation({ summary: 'Partner detail with shops and staff' })
  getPartner(@Param('id', ParseUUIDPipe) id: string) {
    return this.partners.getPartner(id);
  }

  @Post('partners')
  @HttpCode(201)
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Create a partner organization (optional first shop)' })
  createPartner(
    @CurrentActor() actor: ActorContext,
    @Body(new ZodValidationPipe(createAdminPartnerSchema)) body: CreateAdminPartnerBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.partners.createPartner(actor, body, readRequestMeta(request));
  }

  @Patch('partners/:id')
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Update partner fields including commission_bps' })
  updatePartner(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateAdminPartnerSchema)) body: UpdateAdminPartnerBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.partners.updatePartner(actor, id, body, readRequestMeta(request));
  }

  @Post('merchants/:id/staff')
  @HttpCode(201)
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Create merchant staff with password + TOTP (secret shown once)' })
  createMerchantStaff(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(createMerchantStaffSchema)) body: CreateMerchantStaffBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.staff.createMerchantStaff(actor, id, body, readRequestMeta(request));
  }

  @Post('partners/:id/staff')
  @HttpCode(201)
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Create partner staff with password + TOTP (secret shown once)' })
  createPartnerStaff(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(createPartnerStaffSchema)) body: CreatePartnerStaffBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.staff.createPartnerStaff(actor, id, body, readRequestMeta(request));
  }

  @Patch('staff/:id')
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({ summary: 'Enable or disable a merchant/partner staff user' })
  updateStaffStatus(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateStaffStatusSchema)) body: UpdateStaffStatusBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.staff.updateStaffStatus(actor, id, body, readRequestMeta(request));
  }

  @Post('staff/:id/reset-credentials')
  @HttpCode(200)
  @RequirePermissions('admin:tenants:manage')
  @ApiOperation({
    summary: 'Reset password + TOTP for staff (audited; previous authenticator stops working)',
  })
  resetStaffCredentials(
    @CurrentActor() actor: ActorContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(resetStaffCredentialsSchema)) body: ResetStaffCredentialsBody,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.staff.resetCredentials(actor, id, body, readRequestMeta(request));
  }
}
