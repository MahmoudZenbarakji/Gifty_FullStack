import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { isIpAllowlisted } from '@gifty/config';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import type { AuthenticatedRequest } from './auth.decorators';

/**
 * Enforces IP allowlisting on company_admin endpoints as a defense-in-depth layer
 * behind Cloudflare WAF edge IP allowlisting on admin.*.
 */
@Injectable()
export class AdminIpAllowlistGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const forwardedFor = request.headers['x-forwarded-for'];
    const clientIp =
      typeof forwardedFor === 'string'
        ? forwardedFor.split(',')[0]?.trim()
        : request.ip;

    if (!isIpAllowlisted(clientIp, this.config.adminIpAllowlist)) {
      throw new ForbiddenException('IP address is not allowlisted for company admin access');
    }

    return true;
  }
}
