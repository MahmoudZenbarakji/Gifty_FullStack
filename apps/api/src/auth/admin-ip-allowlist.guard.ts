import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { isIpAllowlisted } from '@gifty/config';
import { AuditService } from '../common/audit.service';
import { readRequestMeta } from '../common/request-context';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';
import type { AuthenticatedRequest } from './auth.decorators';

/**
 * Enforces IP allowlisting on company_admin endpoints as a defense-in-depth layer
 * behind Cloudflare WAF edge IP allowlisting on admin.*.
 */
@Injectable()
export class AdminIpAllowlistGuard implements CanActivate {
  constructor(
    @Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig,
    @Optional() private readonly audit?: AuditService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const forwardedFor = request.headers['x-forwarded-for'];
    const clientIp =
      typeof forwardedFor === 'string'
        ? forwardedFor.split(',')[0]?.trim()
        : request.ip;

    if (!isIpAllowlisted(clientIp, this.config.adminIpAllowlist)) {
      // Best effort: the denial itself must not depend on the audit write succeeding.
      this.audit
        ?.record({
          action: 'admin.ip_denied',
          outcome: 'denied',
          actor: { actorId: 'anonymous', realm: 'company_admin', role: 'company_auditor' },
          meta: readRequestMeta(request),
        })
        .catch(() => undefined);
      throw new ForbiddenException('IP address is not allowlisted for company admin access');
    }

    return true;
  }
}
