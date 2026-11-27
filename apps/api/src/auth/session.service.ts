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
