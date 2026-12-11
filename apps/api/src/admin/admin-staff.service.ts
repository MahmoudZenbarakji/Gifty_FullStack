import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { ActorContext } from '@gifty/config';
import type {
  AdminStaffCredentialsDto,
  AdminStaffUserDto,
  CreateMerchantStaffBody,
  CreatePartnerStaffBody,
  ResetStaffCredentialsBody,
  StaffUserStatus,
  UpdateStaffStatusBody,
} from '@gifty/contracts';
import {
  merchantBranches,
  merchants,
  partnerShops,
  partners,
  userRoles,
  users,
  type DatabaseHandle,
} from '@gifty/db';
import {
  encryptString,
  generateTotpSecret,
  hashPassword,
  parseHexKey,
} from '@gifty/domain';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { AuditService } from '../common/audit.service';
import { ApiException } from '../common/errors';
import type { RequestMeta } from '../common/request-context';
import { SessionService } from '../auth/session.service';
import { DATABASE_TOKEN } from '../infra/infra.module';
import { generatePassword } from '../provision/provision';

type StaffRow = {
  id: string;
  email: string | null;
  displayName: string | null;
  status: 'active' | 'suspended' | 'anonymized';
  totpEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
  role: string;
  merchantId: string | null;
  branchId: string | null;
  partnerId: string | null;
  shopId: string | null;
};

function otpauthUri(email: string, secret: string): string {
  return `otpauth://totp/GIFTY:${encodeURIComponent(email)}?secret=${secret}&issuer=GIFTY&algorithm=SHA1&digits=6&period=30`;
}

function toStaffDto(row: StaffRow): AdminStaffUserDto {
  if (row.status === 'anonymized') {
    throw new ApiException(HttpStatus.GONE, 'STAFF_ANONYMIZED', 'Staff user was anonymized');
  }
  if (!row.email) {
    throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, 'INTERNAL', 'Staff user missing email');
  }
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    role: row.role,
    status: row.status,
    totpEnabled: row.totpEnabled,
    merchantId: row.merchantId,
    branchId: row.branchId,
    partnerId: row.partnerId,
    shopId: row.shopId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class AdminStaffService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
  ) {}

  async listMerchantStaff(merchantId: string): Promise<AdminStaffUserDto[]> {
    const rows = await this.queryStaff('merchant_staff', { merchantId });
    return rows.map(toStaffDto);
  }

  async listPartnerStaff(partnerId: string): Promise<AdminStaffUserDto[]> {
    const rows = await this.queryStaff('partner_staff', { partnerId });
    return rows.map(toStaffDto);
  }

  async createMerchantStaff(
    actor: ActorContext,
    merchantId: string,
    body: CreateMerchantStaffBody,
    meta: RequestMeta,
  ): Promise<AdminStaffCredentialsDto> {
    const [merchant] = await this.database.db
      .select({ id: merchants.id })
      .from(merchants)
      .where(eq(merchants.id, merchantId))
      .limit(1);
    if (!merchant) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'MERCHANT_NOT_FOUND', 'Merchant not found');
    }

    const branchId = body.role === 'merchant_admin' ? (body.branchId ?? null) : body.branchId!;
    if (branchId) {
      const [branch] = await this.database.db
        .select({ id: merchantBranches.id })
        .from(merchantBranches)
        .where(and(eq(merchantBranches.id, branchId), eq(merchantBranches.merchantId, merchantId)))
        .limit(1);
      if (!branch) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'BRANCH_NOT_FOUND', 'Branch not found on this merchant');
      }
    }

    return this.issueStaff(actor, meta, {
      realm: 'merchant_staff',
      email: body.email,
      displayName: body.displayName,
      role: body.role,
      merchantId,
      branchId,
      partnerId: null,
      shopId: null,
      password: body.password,
      reset: false,
    });
  }

  async createPartnerStaff(
    actor: ActorContext,
    partnerId: string,
    body: CreatePartnerStaffBody,
    meta: RequestMeta,
  ): Promise<AdminStaffCredentialsDto> {
    const [partner] = await this.database.db
      .select({ id: partners.id })
      .from(partners)
      .where(eq(partners.id, partnerId))
      .limit(1);
    if (!partner) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'PARTNER_NOT_FOUND', 'Partner not found');
    }

    const [shop] = await this.database.db
      .select({ id: partnerShops.id })
      .from(partnerShops)
      .where(and(eq(partnerShops.id, body.shopId), eq(partnerShops.partnerId, partnerId)))
      .limit(1);
    if (!shop) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'SHOP_NOT_FOUND', 'Shop not found on this partner');
    }

    return this.issueStaff(actor, meta, {
      realm: 'partner_staff',
      email: body.email,
      displayName: body.displayName,
      role: body.role,
      merchantId: null,
      branchId: null,
      partnerId,
      shopId: body.shopId,
      password: body.password,
      reset: false,
    });
  }

  async updateStaffStatus(
    actor: ActorContext,
    userId: string,
    body: UpdateStaffStatusBody,
    meta: RequestMeta,
  ): Promise<AdminStaffUserDto> {
    const current = await this.requireTenantStaff(userId);
    if (current.status === body.status) {
      return toStaffDto(current);
    }

    const [updated] = await this.database.db
      .update(users)
      .set({ status: body.status, updatedAt: sql`now()` })
      .where(eq(users.id, userId))
      .returning({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        status: users.status,
        totpEnabled: users.totpEnabled,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      });
    if (!updated) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'STAFF_NOT_FOUND', 'Staff user not found');
    }

    const revoked = await this.sessions.revokeAllForUser(userId);
    await this.audit.record({
      action: body.status === 'active' ? 'admin.staff.user_enabled' : 'admin.staff.user_disabled',
      outcome: 'success',
      actor,
      meta,
      targetType: 'user',
      targetId: userId,
      metadata: {
        realm: current.realm,
        role: current.role,
        email: current.email,
        previousStatus: current.status,
        status: body.status,
        sessionsRevoked: revoked,
        merchantId: current.merchantId,
        partnerId: current.partnerId,
      },
    });

    return toStaffDto({ ...current, ...updated });
  }

  async resetCredentials(
    actor: ActorContext,
    userId: string,
    body: ResetStaffCredentialsBody,
    meta: RequestMeta,
  ): Promise<AdminStaffCredentialsDto> {
    const current = await this.requireTenantStaff(userId);
    return this.issueStaff(actor, meta, {
      realm: current.realm,
      email: current.email!,
      displayName: current.displayName ?? current.email!,
      role: current.role,
      merchantId: current.merchantId,
      branchId: current.branchId,
      partnerId: current.partnerId,
      shopId: current.shopId,
      password: body.password,
      reset: true,
      existingUserId: userId,
    });
  }

  private async queryStaff(
    realm: 'merchant_staff' | 'partner_staff',
    scope: { merchantId?: string; partnerId?: string },
  ): Promise<StaffRow[]> {
    const conditions = [eq(users.realm, realm), eq(userRoles.realm, realm)];
    if (scope.merchantId) conditions.push(eq(userRoles.merchantId, scope.merchantId));
    if (scope.partnerId) conditions.push(eq(userRoles.partnerId, scope.partnerId));

    return this.database.db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        status: users.status,
        totpEnabled: users.totpEnabled,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
        role: userRoles.role,
        merchantId: userRoles.merchantId,
        branchId: userRoles.branchId,
        partnerId: userRoles.partnerId,
        shopId: userRoles.shopId,
      })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .where(and(...conditions))
      .orderBy(asc(users.email));
  }

  private async requireTenantStaff(userId: string): Promise<StaffRow & { realm: 'merchant_staff' | 'partner_staff' }> {
    const [found] = await this.database.db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        status: users.status,
        totpEnabled: users.totpEnabled,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
        realm: users.realm,
        role: userRoles.role,
        merchantId: userRoles.merchantId,
        branchId: userRoles.branchId,
        partnerId: userRoles.partnerId,
        shopId: userRoles.shopId,
      })
      .from(users)
      .innerJoin(userRoles, and(eq(userRoles.userId, users.id), eq(userRoles.realm, users.realm)))
      .where(eq(users.id, userId))
      .limit(1);

    if (!found || (found.realm !== 'merchant_staff' && found.realm !== 'partner_staff')) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'STAFF_NOT_FOUND', 'Staff user not found');
    }
    if (found.status === 'anonymized') {
      throw new ApiException(HttpStatus.GONE, 'STAFF_ANONYMIZED', 'Staff user was anonymized');
    }
    return found as StaffRow & { realm: 'merchant_staff' | 'partner_staff' };
  }

  private async issueStaff(
    actor: ActorContext,
    meta: RequestMeta,
    input: {
      realm: 'merchant_staff' | 'partner_staff';
      email: string;
      displayName: string;
      role: string;
      merchantId: string | null;
      branchId: string | null;
      partnerId: string | null;
      shopId: string | null;
      password?: string;
      reset: boolean;
      existingUserId?: string;
    },
  ): Promise<AdminStaffCredentialsDto> {
    const email = input.email.trim().toLowerCase();
    const [existing] = await this.database.db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(and(eq(users.realm, input.realm), eq(users.email, email)))
      .limit(1);

    if (existing && !input.reset) {
      throw new ApiException(HttpStatus.CONFLICT, 'STAFF_EMAIL_TAKEN', 'A staff user with this email already exists');
    }
    if (input.reset && input.existingUserId && existing && existing.id !== input.existingUserId) {
      throw new ApiException(HttpStatus.CONFLICT, 'STAFF_EMAIL_TAKEN', 'A staff user with this email already exists');
    }
    if (input.reset && !existing && !input.existingUserId) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'STAFF_NOT_FOUND', 'Staff user not found');
    }

    const password = input.password ?? generatePassword();
    const totpSecret = generateTotpSecret();
    const passwordHash = await hashPassword(password);
    const totpSecretEncrypted = encryptString(
      parseHexKey(this.config.secrets.totpEncryptionKey, 'TOTP_ENCRYPTION_KEY'),
      1,
      totpSecret,
    );

    const userId = await this.database.db.transaction(async (tx) => {
      await tx
        .insert(users)
        .values({
          realm: input.realm,
          email,
          displayName: input.displayName,
          passwordHash,
          totpEnabled: true,
          totpSecretEncrypted,
          preferredLocale: 'ar',
          status: 'active',
        })
        .onConflictDoUpdate({
          target: [users.realm, users.email],
          set: {
            passwordHash,
            totpEnabled: true,
            totpSecretEncrypted,
            displayName: input.displayName,
            status: 'active',
            updatedAt: sql`now()`,
          },
        });
      const [user] = await tx
        .select({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          status: users.status,
          totpEnabled: users.totpEnabled,
          createdAt: users.createdAt,
          updatedAt: users.updatedAt,
        })
        .from(users)
        .where(and(eq(users.realm, input.realm), eq(users.email, email)))
        .limit(1);
      if (!user) throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, 'INTERNAL', 'Staff upsert failed');

      await tx.delete(userRoles).where(eq(userRoles.userId, user.id));
      await tx.insert(userRoles).values({
        userId: user.id,
        realm: input.realm,
        role: input.role as never,
        merchantId: input.merchantId,
        branchId: input.branchId,
        partnerId: input.partnerId,
        shopId: input.shopId,
      });
      return user.id;
    });

    if (input.reset) {
      await this.sessions.revokeAllForUser(userId);
    }

    await this.audit.record({
      action: input.reset ? 'admin.staff.credentials_reset' : 'admin.staff.user_created',
      outcome: 'success',
      actor,
      meta,
      targetType: 'user',
      targetId: userId,
      metadata: {
        realm: input.realm,
        role: input.role,
        email,
        merchantId: input.merchantId,
        branchId: input.branchId,
        partnerId: input.partnerId,
        shopId: input.shopId,
        passwordProvided: Boolean(input.password),
      },
    });

    const [row] = await this.queryStaff(input.realm, {
      merchantId: input.merchantId ?? undefined,
      partnerId: input.partnerId ?? undefined,
    }).then((rows) => rows.filter((r) => r.id === userId));

    if (!row) {
      throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, 'INTERNAL', 'Staff missing after issue');
    }

    return {
      ...toStaffDto(row),
      password,
      totpSecret,
      otpauthUri: otpauthUri(email, totpSecret),
    };
  }
}

export type { StaffUserStatus };
