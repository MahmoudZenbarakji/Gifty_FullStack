import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ActorContext } from '@gifty/config';
import { AdminIpAllowlistGuard } from '../auth/admin-ip-allowlist.guard';
import {
  CurrentActor,
  RequirePermissions,
  RequireRealm,
  RequireTotp,
} from '../auth/auth.decorators';
import { RealmAuthGuard } from '../auth/realm-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { ONLINE_PAYMENT_RAILS } from '../payments/payment-provider.interface';

@ApiTags('foundation')
@Controller('foundation')
export class FoundationController {
  constructor(@Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig) {}

  @Get('status')
  @ApiOperation({ summary: 'Phase 1 foundation & locked pilot configuration status' })
  status() {
    return {
      phase: 'phase-1-foundation',
      appEnv: this.config.env.APP_ENV,
      marketCountryCode: this.config.env.MARKET_COUNTRY_CODE,
      defaultCurrencyCode: this.config.env.DEFAULT_CURRENCY_CODE,
      payments: {
        partnerCashRealPath: this.config.env.PARTNER_CASH_ENABLED,
        onlineRailsMode: this.config.env.ONLINE_PAYMENTS_MODE,
        onlineRails: ONLINE_PAYMENT_RAILS,
      },
      governance: {
        makerChecker: 'two_admin_enforced',
        ledgerImmutability: 'db_trigger_enforced',
        auditImmutability: 'db_trigger_enforced',
      },
    };
  }

  @Get('admin/maker-checker')
  @UseGuards(AdminIpAllowlistGuard, RealmAuthGuard, RolesGuard)
  @RequireRealm('company_admin')
  @RequireTotp()
  @RequirePermissions('admin:audit:read')
  @ApiOperation({ summary: 'Protected company-admin probe verifying IP allowlist + 2FA + RBAC' })
  adminMakerChecker(@CurrentActor() actor: ActorContext) {
    return {
      actorId: actor.actorId,
      role: actor.role,
      policy: {
        selfApprovalAllowed: false,
        dbConstraint: 'chk_approval_requests_no_self_approval',
        soloFounderPattern: 'two_distinct_company_admin_accounts',
      },
    };
  }

  @Get('merchant/probe')
  @UseGuards(RealmAuthGuard, RolesGuard)
  @RequireRealm('merchant_staff')
  @RequireTotp()
  @RequirePermissions('merchant:cards:lookup')
  @ApiOperation({ summary: 'Protected merchant-staff realm isolation probe' })
  merchantProbe(@CurrentActor() actor: ActorContext) {
    return {
      realm: actor.realm,
      role: actor.role,
      merchantId: actor.merchantId ?? null,
      branchId: actor.branchId ?? null,
    };
  }

  @Get('partner/probe')
  @UseGuards(RealmAuthGuard, RolesGuard)
  @RequireRealm('partner_staff')
  @RequireTotp()
  @RequirePermissions('partner:codes:lookup')
  @ApiOperation({ summary: 'Protected partner-staff realm isolation probe' })
  partnerProbe(@CurrentActor() actor: ActorContext) {
    return {
      realm: actor.realm,
      role: actor.role,
      partnerId: actor.partnerId ?? null,
      shopId: actor.shopId ?? null,
    };
  }
}
