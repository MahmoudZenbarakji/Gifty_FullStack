import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { ROLES, roleMatchesRealm, type ActorContext, type AuthRealm, type Role } from '@gifty/config';
import { generateSessionToken, hashSessionToken } from '@gifty/domain';
import { sessions, userRoles, users, type DatabaseHandle } from '@gifty/db';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { DATABASE_TOKEN } from '../infra/infra.module';

export interface CreatedSession {
  readonly token: string;
  readonly expiresAt: Date;
}

export interface ResolvedSession {
  readonly actor: ActorContext;
  readonly sessionId: string;
  readonly displayName: string | null;
}

@Injectable()
export class SessionService {
  constructor(
    @Inject(DATABASE_TOKEN) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
  ) {}

  async create(input: {
    userId: string;
    realm: AuthRealm;
    totpVerified: boolean;
    ttlHours: number;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<CreatedSession> {
    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + input.ttlHours * 3_600_000);
    await this.database.db.insert(sessions).values({
      userId: input.userId,
      realm: input.realm,
      tokenHash: hashSessionToken(this.config.secrets.sessionSecret, token),
      totpVerified: input.totpVerified,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      expiresAt,
    });
    return { token, expiresAt };
  }

  async revoke(token: string): Promise<void> {
    await this.database.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.tokenHash, hashSessionToken(this.config.secrets.sessionSecret, token)),
          isNull(sessions.revokedAt),
        ),
      );
  }

  /** Revoke every active session for a user (disable / credential reset). */
  async revokeAllForUser(userId: string): Promise<number> {
    const revoked = await this.database.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return revoked.length;
  }

  /**
   * Admin sessions end after ADMIN_SESSION_IDLE_MINUTES without a request. Activity is recorded at
   * most once a minute so a busy dashboard does not write on every call.
   */
  private async touchAdminSession(sessionId: string, lastSeenAt: Date): Promise<boolean> {
    const now = Date.now();
    if (now - lastSeenAt.getTime() > this.config.env.ADMIN_SESSION_IDLE_MINUTES * 60_000) {
      await this.database.db
        .update(sessions)
        .set({ revokedAt: new Date(now) })
        .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
      return false;
    }
    if (now - lastSeenAt.getTime() > 60_000) {
      await this.database.db.update(sessions).set({ lastSeenAt: new Date(now) }).where(eq(sessions.id, sessionId));
    }
    return true;
  }

  /** Resolves an opaque bearer token into a realm-scoped ActorContext, or null when invalid. */
  async resolve(token: string): Promise<ResolvedSession | null> {
    const tokenHash = hashSessionToken(this.config.secrets.sessionSecret, token);
    const [row] = await this.database.db
      .select({
        sessionId: sessions.id,
        sessionRealm: sessions.realm,
        totpVerified: sessions.totpVerified,
        userId: users.id,
        userRealm: users.realm,
        userStatus: users.status,
        displayName: users.displayName,
        lastSeenAt: sessions.lastSeenAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
        ),
      )
      .limit(1);

    if (!row || row.userStatus !== 'active' || row.sessionRealm !== row.userRealm) {
      return null;
    }

    if (row.userRealm === 'company_admin' && !(await this.touchAdminSession(row.sessionId, row.lastSeenAt))) {
      return null;
    }

    if (row.userRealm === 'customer') {
      return {
        sessionId: row.sessionId,
        displayName: row.displayName,
        actor: {
          actorId: row.userId,
          realm: 'customer',
          role: 'customer',
          totpVerified: false,
        },
      };
    }

    const [grant] = await this.database.db
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.userId, row.userId), eq(userRoles.realm, row.userRealm)))
      .limit(1);
    if (!grant || !(ROLES as readonly string[]).includes(grant.role)) {
      return null;
    }
    const role = grant.role as Role;
    if (!roleMatchesRealm(role, row.userRealm)) {
      return null;
    }

    return {
      sessionId: row.sessionId,
      displayName: row.displayName,
      actor: {
        actorId: row.userId,
        realm: row.userRealm,
        role,
        totpVerified: row.totpVerified,
        merchantId: grant.merchantId ?? undefined,
        branchId: grant.branchId ?? undefined,
        partnerId: grant.partnerId ?? undefined,
        shopId: grant.shopId ?? undefined,
      },
    };
  }
}
