import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { ActorContext, AuthRealm, Permission } from '@gifty/config';

export const REQUIRED_REALMS_KEY = 'gifty:required_realms';
export const REQUIRED_PERMISSIONS_KEY = 'gifty:required_permissions';
export const REQUIRE_TOTP_KEY = 'gifty:require_totp';

export const RequireRealm = (...realms: AuthRealm[]) => SetMetadata(REQUIRED_REALMS_KEY, realms);

export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);

export const RequireTotp = () => SetMetadata(REQUIRE_TOTP_KEY, true);

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  actor?: ActorContext;
  correlationId?: string;
  sessionToken?: string;
}

export const CurrentActor = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ActorContext | undefined => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    return request.actor;
  },
);
