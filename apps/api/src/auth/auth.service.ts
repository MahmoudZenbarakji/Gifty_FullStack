import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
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
  OtpRequestResultDto,
  PartnerLoginBody,
  RequestOtpBody,
  SessionDto,
  VerifyOtpBody,
} from '@gifty/contracts';
import { otpChallenges, userRoles, users, type DatabaseHandle } from '@gifty/db';
import { AuditService, anonymousActor } from '../common/audit.service';
import { ApiException } from '../common/errors';
import { RateLimiter } from '../common/rate-limiter';
import type { RequestMeta } from '../common/request-context';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { OTP_DELIVERY_TOKEN, type OtpDelivery } from '../notifications/otp-delivery';
import { SessionService } from './session.service';

const PARTNER_LOGIN_MAX_FAILURES = 5;
const PARTNER_LOGIN_WINDOW_SECONDS = 900;

@Injectable()
export class AuthService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    @Inject(OTP_DELIVERY_TOKEN) private readonly otpDelivery: OtpDelivery,
    private readonly sessions: SessionService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async requestOtp(body: RequestOtpBody, meta: RequestMeta): Promise<OtpRequestResultDto> {
    const destination = normalizeDestination(body.channel, body.destination);
    if (!destination) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'INVALID_DESTINATION', 'Invalid phone number or email');
    }

    await this.limiter.hit({ key: `otp-req:dest:${destination}`, limit: 3, windowSeconds: 600 });
    if (meta.ipAddress) {
      await this.limiter.hit({ key: `otp-req:ip:${meta.ipAddress}`, limit: 20, windowSeconds: 3600 });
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

    await this.otpDelivery.deliver(body.channel, destination, code);

    return {
      status: 'sent',
      deliveryMode: this.otpDelivery.mode,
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

  async partnerLogin(body: PartnerLoginBody, meta: RequestMeta): Promise<SessionDto> {
    const email = body.email.trim().toLowerCase();
    const failureKey = `partner-login-fail:${email}`;
    if (meta.ipAddress) {
      await this.limiter.hit({ key: `partner-login:ip:${meta.ipAddress}`, limit: 40, windowSeconds: 900 });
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
        action: 'partner.login',
        outcome: 'failure',
        actor: anonymousActor('partner_staff', actorId),
        meta,
        metadata: { reason },
      });
      throw new ApiException(HttpStatus.UNAUTHORIZED, 'INVALID_CREDENTIALS', 'Invalid credentials');
    };

    const [user] = await this.database.db
      .select()
      .from(users)
      .where(and(eq(users.realm, 'partner_staff'), eq(users.email, email)))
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

    const keyBytes = parseHexKey(this.config.secrets.totpEncryptionKey, 'TOTP_ENCRYPTION_KEY');
    const totpSecret = decryptString(() => keyBytes, user.totpSecretEncrypted);
    if (!verifyTotp(totpSecret, body.totpCode)) {
      return fail('bad_totp', user.id);
    }
    if (!(await this.limiter.once(`totp:${user.id}:${body.totpCode}`, 120))) {
      return fail('totp_replay', user.id);
    }

    const [grant] = await this.database.db
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.userId, user.id), eq(userRoles.realm, 'partner_staff')))
      .limit(1);
    if (!grant || !grant.partnerId) {
      return fail('no_partner_grant', user.id);
    }
    const needsShop = grant.role === 'partner_cashier' || grant.role === 'partner_shop_manager';
    if (needsShop && !grant.shopId) {
      return fail('no_shop_scope', user.id);
    }

    await this.limiter.reset(failureKey);
    const session = await this.sessions.create({
      userId: user.id,
      realm: 'partner_staff',
      totpVerified: true,
      ttlHours: this.config.env.PARTNER_SESSION_TTL_HOURS,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    await this.audit.record({
      action: 'partner.login',
      outcome: 'success',
      actor: {
        actorId: user.id,
        realm: 'partner_staff',
        role: grant.role,
        partnerId: grant.partnerId,
        shopId: grant.shopId ?? undefined,
      },
      meta,
    });

    return {
      token: session.token,
      expiresAt: session.expiresAt.toISOString(),
      user: {
        id: user.id,
        realm: 'partner_staff',
        role: grant.role,
        displayName: user.displayName,
        partnerId: grant.partnerId,
        shopId: grant.shopId,
      },
    };
  }

  async logout(token: string): Promise<void> {
    await this.sessions.revoke(token);
  }
}
