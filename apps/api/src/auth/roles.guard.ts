import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { hasPermission, type Permission } from '@gifty/config';
import { type AuthenticatedRequest, REQUIRED_PERMISSIONS_KEY } from './auth.decorators';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<Permission[] | undefined>(
      REQUIRED_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const actor = request.actor;
    if (!actor) {
      throw new UnauthorizedException('Actor context missing');
    }

    const missing = requiredPermissions.filter(
      (permission) => !hasPermission(actor.role, permission),
    );

    if (missing.length > 0) {
      throw new ForbiddenException(
        `Role "${actor.role}" lacks required permission(s): ${missing.join(', ')}`,
      );
    }

    return true;
  }
}
