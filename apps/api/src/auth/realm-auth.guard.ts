import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AUTH_REALMS,
  ROLES,
  realmRequiresTotp,
  roleMatchesRealm,
  type ActorContext,
  type AuthRealm,
  type Role,
} from '@gifty/config';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import { SessionService } from './session.service';
import {
  type AuthenticatedRequest,
  REQUIRE_TOTP_KEY,
  REQUIRED_REALMS_KEY,
} from './auth.decorators';

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers[name.toLowerCase()];
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

/**
 * Multi-realm authentication guard.
 *
 * Requests authenticate with `Authorization: Bearer <opaque session token>` resolved against the
 * PostgreSQL `sessions` table; realm, role and tenant scope (partner/shop/merchant/branch) come from
 * the session's user grant, never from request input. Header-based stub actors remain available
 * ONLY when AUTH_STUB_MODE=true (config refuses that outside local/testing) and no bearer is sent.
 * Realm isolation, role-to-realm binding and mandatory staff TOTP are enforced for both paths.
 */
@Injectable()
export class RealmAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const actor = await this.resolveActor(request);

    if (!actor) {
      throw new UnauthorizedException('Authentication required');
    }

    if (!roleMatchesRealm(actor.role, actor.realm)) {
      throw new ForbiddenException('Role does not belong to authenticated realm');
    }

    const requiredRealms = this.reflector.getAllAndOverride<AuthRealm[] | undefined>(
      REQUIRED_REALMS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (requiredRealms && requiredRealms.length > 0 && !requiredRealms.includes(actor.realm)) {
      throw new ForbiddenException(
        `Cross-realm access denied: realm "${actor.realm}" is not permitted on this endpoint`,
      );
    }

    const explicitTotp = this.reflector.getAllAndOverride<boolean | undefined>(REQUIRE_TOTP_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if ((explicitTotp || realmRequiresTotp(actor.realm)) && !actor.totpVerified) {
      throw new ForbiddenException('TOTP two-factor verification is required for this realm');
    }

    request.actor = actor;
    return true;
  }

  private async resolveActor(request: AuthenticatedRequest): Promise<ActorContext | undefined> {
    if (request.actor) {
      return request.actor;
    }

    const authorization = readHeader(request.headers, 'authorization');
    if (authorization) {
      const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
      if (!match?.[1]) {
        throw new UnauthorizedException('Malformed Authorization header');
      }
      const resolved = await this.sessions.resolve(match[1]);
      if (!resolved) {
        throw new UnauthorizedException('Invalid or expired session');
      }
      request.sessionToken = match[1];
      return resolved.actor;
    }

    if (!this.config.env.AUTH_STUB_MODE || this.config.env.APP_ENV === 'production') {
      return undefined;
    }

    const actorId = readHeader(request.headers, 'x-gifty-actor-id');
    const realm = readHeader(request.headers, 'x-gifty-actor-realm') as AuthRealm | undefined;
    const role = readHeader(request.headers, 'x-gifty-actor-role') as Role | undefined;

    if (!actorId || !realm || !role) {
      return undefined;
    }

    if (!(AUTH_REALMS as readonly string[]).includes(realm)) {
      throw new UnauthorizedException('Invalid authentication realm');
    }
    if (!(ROLES as readonly string[]).includes(role)) {
      throw new UnauthorizedException('Invalid actor role');
    }

    const totpVerified = readHeader(request.headers, 'x-gifty-totp-verified') === 'true';

    return {
      actorId,
      realm,
      role,
      totpVerified,
      merchantId: readHeader(request.headers, 'x-gifty-merchant-id'),
      branchId: readHeader(request.headers, 'x-gifty-branch-id'),
      partnerId: readHeader(request.headers, 'x-gifty-partner-id'),
      shopId: readHeader(request.headers, 'x-gifty-shop-id'),
    };
  }
}
