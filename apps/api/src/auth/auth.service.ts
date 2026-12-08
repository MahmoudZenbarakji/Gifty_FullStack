import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import {
  burnPasswordCheck,
  decryptString,
  generateOtpCode,
  hashOtp,
  normalizeDestination,
  otpMatches,
  parseHexKey,
  verifyPassword,
  verifyTotp,
} from '@gifty/domain';
import type {
  AdminLoginBody,
  OtpRequestResultDto,
  MerchantLoginBody,
  PartnerLoginBody,
  RequestOtpBody,
  SessionDto,
  SessionUserDto,
  VerifyOtpBody,
} from '@gifty/contracts';
import { merchantBranches, merchants, otpChallenges, userRoles, users, type DatabaseHandle } from '@gifty/db';
import { SmsDeliveryError, type SmsProvider } from '@gifty/sms';
import { AuditService, anonymousActor } from '../common/audit.service';
import { ApiException } from '../common/errors';
import { RateLimiter } from '../common/rate-limiter';
import type { RequestMeta } from '../common/request-context';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { SMS_PROVIDER_TOKEN } from '../notifications/sms.module';
import { SessionService } from './session.service';

const PARTNER_LOGIN_MAX_FAILURES = 5;
const PARTNER_LOGIN_WINDOW_SECONDS = 900;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    @Inject(SMS_PROVIDER_TOKEN) private readonly sms: SmsProvider,
    private readonly sessions: SessionService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async requestOtp(body: RequestOtpBody, meta: RequestMeta): Promise<OtpRequestResultDto> {
    const destination = normalizeDestination(body.channel, body.destination);
    if (!destination) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_DESTINATION', 'Invalid phone number or email');
    }

    if (body.channel === 'email' && this.sms.mode === 'live') {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'CHANNEL_UNAVAILABLE', 'Sign-in by email is not available yet');
    }

    const limits = this.config.sms.limits;
    if (meta.ipAddress) {
      await this.limiter.hit({ key: `otp-req:ip:${meta.ipAddress}`, limit: 20, windowSeconds: 3600 });
    }
    await this.limiter.hit({ key: `otp-req:dest:${destination}`, limit: 3, windowSeconds: 600 });
    if (limits.dailyPerDestination > 0) {
      await this.limiter.hit({
        key: `otp-req:dest-day:${destination}`,
        limit: limits.dailyPerDestination,
        windowSeconds: 86_400,
      });
    }
    if (limits.globalHourly > 0) {
      await this.limiter.hit({ key: 'otp-req:global', limit: limits.globalHourly, windowSeconds: 3600 });
    }
    const cooldownKey = `otp-cooldown:${destination}`;
    if (limits.resendCooldownSeconds > 0 && !(await this.limiter.once(cooldownKey, limits.resendCooldownSeconds))) {
      throw new ApiException(
        HttpStatus.TOO_MANY_REQUESTS,
        'OTP_COOLDOWN',
        `A code was just sent. Wait ${limits.resendCooldownSeconds} seconds before requesting another.`,
      );
    }

    const code = generateOtpCode();
    const ttl = this.config.env.OTP_TTL_SECONDS;
    const challengeId = randomUUID();
    await this.database.db.insert(otpChallenges).values({
      id: challengeId,
      realm: 'customer',
      channel: body.channel,
      destination,
      codeHash: hashOtp(this.config.secrets.otpSecret, challengeId, code),
      expiresAt: new Date(Date.now() + ttl * 1000),
      ipAddress: meta.ipAddress,
    });

    try {
      await this.sms.sendOtp({
        to: destination,
        code,
        ttlSeconds: ttl,
        locale: body.locale ?? this.config.sms.defaultLocale,
        reference: challengeId,
      });
    } catch (error) {
      await this.database.db
        .update(otpChallenges)
        .set({ consumedAt: new Date() })
        .where(eq(otpChallenges.id, challengeId));
      await this.limiter.release(cooldownKey);
      this.logger.warn(
        `OTP delivery failed (${this.sms.name}${error instanceof SmsDeliveryError && error.status ? `, HTTP ${error.status}` : ''})`,
      );
      throw new ApiException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'SMS_DELIVERY_FAILED',
        'The verification code could not be sent. Try again shortly.',
      );
    }

    return {
      status: 'sent',
      deliveryMode: this.sms.mode,
      expiresInSeconds: ttl,
      ...(this.config.exposeDevOtp ? { devCode: code } : {}),
    };
  }

  async verifyOtp(body: VerifyOtpBody, meta: RequestMeta): Promise<SessionDto> {
    const destination = normalizeDestination(body.channel, body.destination);
    if (!destination) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_DESTINATION', 'Invalid phone number or email');
    }
    await this.limiter.hit({ key: `otp-verify:dest:${destination}`, limit: 15, windowSeconds: 900 });

    const outcome = await this.database.db.transaction(async (tx) => {
      const [challenge] = await tx
        .select()
        .from(otpChallenges)
        .where(
          and(
            eq(otpChallenges.realm, 'customer'),
            eq(otpChallenges.channel, body.channel),
            eq(otpChallenges.destination, destination),
            isNull(otpChallenges.consumedAt),
            gt(otpChallenges.expiresAt, new Date()),
          ),
        )
        .orderBy(desc(otpChallenges.createdAt))
        .limit(1)
        .for('update');

      if (!challenge) {
        return { kind: 'invalid' as const };
      }
      if (challenge.attempts >= challenge.maxAttempts) {
        return { kind: 'locked' as const };
      }
      if (!otpMatches(challenge.codeHash, this.config.secrets.otpSecret, challenge.id, body.code)) {
        await tx
          .update(otpChallenges)
          .set({ attempts: sql`${otpChallenges.attempts} + 1` })
          .where(eq(otpChallenges.id, challenge.id));
        return { kind: 'invalid' as const };
      }

      await tx.update(otpChallenges).set({ consumedAt: new Date() }).where(eq(otpChallenges.id, challenge.id));

      const contact = body.channel === 'email' ? { email: destination } : { phone: destination };
      await tx
        .insert(users)
        .values({
          realm: 'customer',
          ...contact,
          displayName: body.displayName,
          preferredLocale: body.locale ?? 'ar',
        })
        .onConflictDoNothing();
      const [user] = await tx
        .select()
        .from(users)
        .where(
          and(
            eq(users.realm, 'customer'),
            body.channel === 'email' ? eq(users.email, destination) : eq(users.phone, destination),
          ),
        )
        .limit(1);
      return user ? { kind: 'ok' as const, user } : { kind: 'invalid' as const };
    });

    if (outcome.kind === 'locked') {
      throw new ApiException(
        HttpStatus.TOO_MANY_REQUESTS,
        'OTP_LOCKED',
        'Too many wrong codes. Request a new code.',
      );
    }
    if (outcome.kind === 'invalid') {
      throw new ApiException(HttpStatus.UNAUTHORIZED, 'INVALID_OTP', 'Invalid or expired code');
    }
    const { user } = outcome;
    if (user.status !== 'active') {
      throw new ApiException(HttpStatus.FORBIDDEN, 'ACCOUNT_DISABLED', 'This account is not active');
    }

    const session = await this.sessions.create({
      userId: user.id,
      realm: 'customer',
      totpVerified: false,
      ttlHours: this.config.env.CUSTOMER_SESSION_TTL_HOURS,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    await this.audit.record({
      action: 'customer.login',
      outcome: 'success',
      actor: { actorId: user.id, realm: 'customer', role: 'customer' },
      meta,
    });

    return {
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      user: { id: user.id, realm: 'customer', role: 'customer', displayName: user.displayName },
    };
  }

  partnerLogin(body: PartnerLoginBody, meta: RequestMeta): Promise<SessionDto> {
    return this.staffLogin('partner_staff', body, meta);
  }

  merchantLogin(body: MerchantLoginBody, meta: RequestMeta): Promise<SessionDto> {
    return this.staffLogin('merchant_staff', body, meta);
  }

  adminLogin(body: AdminLoginBody, meta: RequestMeta): Promise<SessionDto> {
    return this.staffLogin('company_admin', body, meta);
  }

  /**
   * Password + mandatory TOTP login shared by the partner, merchant and company-admin surfaces. The
   * realm is part of every lookup, lockout key and audit action, so an account can never sign in to
   * (or be locked out of) another surface. Tenant scope comes from the user's role grant only.
   */
  private async staffLogin(
    realm: 'partner_staff' | 'merchant_staff' | 'company_admin',
    body: PartnerLoginBody,
    meta: RequestMeta,
  ): Promise<SessionDto> {
    const prefix = realm === 'partner_staff' ? 'partner' : realm === 'merchant_staff' ? 'merchant' : 'admin';
    const email = body.email.trim().toLowerCase();
    const failureKey = `${prefix}-login-fail:${email}`;
    if (meta.ipAddress) {
      await this.limiter.hit({ key: `${prefix}-login:ip:${meta.ipAddress}`, limit: 40, windowSeconds: 900 });
    }
    if (await this.limiter.isBlocked(failureKey, PARTNER_LOGIN_MAX_FAILURES)) {
      throw new ApiException(
        HttpStatus.TOO_MANY_REQUESTS,
        'ACCOUNT_TEMPORARILY_LOCKED',
        'Too many failed sign-in attempts. Try again later.',
      );
    }

    const fail = async (reason: string, actorId: string): Promise<never> => {
      await this.limiter.record(failureKey, PARTNER_LOGIN_WINDOW_SECONDS);
      await this.audit.record({
        action: `${prefix}.login`,
        outcome: 'failure',
        actor: anonymousActor(realm, actorId),
        meta,
        metadata: { reason },
      });
      throw new ApiException(HttpStatus.UNAUTHORIZED, 'INVALID_CREDENTIALS', 'Invalid credentials');
    };

    const [user] = await this.database.db
      .select()
      .from(users)
      .where(and(eq(users.realm, realm), eq(users.email, email)))
      .limit(1);

    if (!user) {
      await burnPasswordCheck(body.password);
      return fail('unknown_user', 'unknown');
    }
    if (!(await verifyPassword(body.password, user.passwordHash))) {
      return fail('bad_password', user.id);
    }
    if (user.status !== 'active' || !user.totpEnabled || !user.totpSecretEncrypted) {
      return fail('account_not_eligible', user.id);
    }

    // Crypto/key failures must not become HTTP 500 after a correct password: treat them like bad TOTP.
    let totpOk = false;
    try {
      const keyBytes = parseHexKey(this.config.secrets.totpEncryptionKey, 'TOTP_ENCRYPTION_KEY');
      const totpSecret = decryptString(() => keyBytes, user.totpSecretEncrypted);
      totpOk = verifyTotp(totpSecret, body.totpCode);
    } catch (error) {
      this.logger.warn(
        `Staff TOTP secret unwrap failed for ${realm} user ${user.id}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return fail('totp_unwrap_failed', user.id);
    }
    if (!totpOk) {
      return fail('bad_totp', user.id);
    }
    if (!(await this.limiter.once(`totp:${user.id}:${body.totpCode}`, 120))) {
      return fail('totp_replay', user.id);
    }

    const [grant] = await this.database.db
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.userId, user.id), eq(userRoles.realm, realm)))
      .limit(1);
    if (!grant) {
      return fail('no_grant', user.id);
    }

    let scope: {
      partnerId?: string;
      shopId?: string;
      merchantId?: string;
      branchId?: string;
      profile: Partial<SessionUserDto>;
    };
    if (realm === 'partner_staff') {
      if (!grant.partnerId) {
        return fail('no_partner_grant', user.id);
      }
      const needsShop = grant.role === 'partner_cashier' || grant.role === 'partner_shop_manager';
      if (needsShop && !grant.shopId) {
        return fail('no_shop_scope', user.id);
      }
      scope = {
        partnerId: grant.partnerId,
        shopId: grant.shopId ?? undefined,
        profile: { partnerId: grant.partnerId, shopId: grant.shopId },
      };
    } else if (realm === 'company_admin') {
      if (grant.merchantId || grant.partnerId || grant.branchId || grant.shopId) {
        return fail('tenant_scoped_admin_grant', user.id);
      }
      scope = { profile: {} };
    } else {
      if (!grant.merchantId) {
        return fail('no_merchant_grant', user.id);
      }
      const needsBranch = grant.role === 'merchant_cashier' || grant.role === 'merchant_branch_manager';
      if (needsBranch && !grant.branchId) {
        return fail('no_branch_scope', user.id);
      }
      const [merchant] = await this.database.db
        .select()
        .from(merchants)
        .where(eq(merchants.id, grant.merchantId))
        .limit(1);
      if (!merchant || merchant.status !== 'active') {
        return fail('merchant_not_active', user.id);
      }
      let branch: typeof merchantBranches.$inferSelect | undefined;
      if (grant.branchId) {
        [branch] = await this.database.db
          .select()
          .from(merchantBranches)
          .where(and(eq(merchantBranches.id, grant.branchId), eq(merchantBranches.merchantId, merchant.id)))
          .limit(1);
        if (!branch || branch.status !== 'active') {
          return fail('branch_not_active', user.id);
        }
      }
      scope = {
        merchantId: merchant.id,
        branchId: branch?.id,
        profile: {
          merchantId: merchant.id,
          branchId: branch?.id ?? null,
          merchantNameAr: merchant.displayNameAr,
          merchantNameEn: merchant.displayNameEn,
          branchNameAr: branch?.nameAr ?? null,
          branchNameEn: branch?.nameEn ?? null,
        },
      };
    }

    await this.limiter.reset(failureKey);
    const session = await this.sessions.create({
      userId: user.id,
      realm,
      totpVerified: true,
      ttlHours:
        realm === 'partner_staff'
          ? this.config.env.PARTNER_SESSION_TTL_HOURS
          : realm === 'merchant_staff'
            ? this.config.env.MERCHANT_SESSION_TTL_HOURS
            : this.config.env.ADMIN_SESSION_TTL_HOURS,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    await this.audit.record({
      action: `${prefix}.login`,
      outcome: 'success',
      actor: {
        actorId: user.id,
        realm,
        role: grant.role,
        partnerId: scope.partnerId,
        shopId: scope.shopId,
        merchantId: scope.merchantId,
        branchId: scope.branchId,
      },
      meta,
    });

    return {
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      user: {
        id: user.id,
        realm,
        role: grant.role,
        displayName: user.displayName,
        ...scope.profile,
      },
    };
  }

  async logout(token: string): Promise<void> {
    await this.sessions.revoke(token);
  }
}
