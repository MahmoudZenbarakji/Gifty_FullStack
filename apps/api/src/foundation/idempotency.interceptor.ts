import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import type { AuthenticatedRequest } from '../auth/auth.decorators';

const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._-]{8,128}$/;

/**
 * Validates the client-supplied Idempotency-Key header on money-moving endpoints.
 * Persisting and replaying responses inside the DB transaction is backed by @gifty/db idempotency_keys.
 */
@Injectable()
export class IdempotencyHeaderInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawHeader = request.headers['idempotency-key'];
    const key = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!key || !IDEMPOTENCY_KEY_REGEX.test(key)) {
      throw new BadRequestException(
        'Missing or invalid Idempotency-Key header (must be 8-128 URL-safe characters)',
      );
    }

    return next.handle();
  }
}
