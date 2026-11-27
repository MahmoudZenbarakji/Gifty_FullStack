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
 * Multi-realm authentication skeleton guard.
 *
 * Phase 1 uses header-based stub actor extraction when AUTH_STUB_MODE=true (non-production local/test)
 * while strictly enforcing realm isolation, role-to-realm binding, and mandatory TOTP for staff/admins.
 * Production session verification (Better Auth + PostgreSQL sessions + Redis revocation) wires in next.
 */
@Injectable()
export class RealmAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const actor = this.resolveActor(request);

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

  private resolveActor(request: AuthenticatedRequest): ActorContext | undefined {
    if (request.actor) {
      return request.actor;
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
