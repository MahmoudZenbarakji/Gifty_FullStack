import type { AuthenticatedRequest } from '../auth/auth.decorators';

export interface RequestMeta {
  readonly ipAddress: string | undefined;
  readonly userAgent: string | undefined;
  readonly correlationId: string;
}

export function readRequestMeta(request: AuthenticatedRequest): RequestMeta {
  const forwarded = request.headers['x-forwarded-for'];
  const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined;
  const ua = request.headers['user-agent'];
  return {
    ipAddress: forwardedIp || request.ip,
    userAgent: typeof ua === 'string' ? ua.slice(0, 400) : undefined,
    correlationId: request.correlationId ?? 'unknown',
  };
}

export function readIdempotencyKey(request: AuthenticatedRequest): string {
  const raw = request.headers['idempotency-key'];
  return (Array.isArray(raw) ? raw[0] : raw) ?? '';
}
