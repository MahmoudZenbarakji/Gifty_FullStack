import { isIpAllowlisted, parseCsvList } from '@gifty/config';
import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { routing } from './i18n/routing';

const intlMiddleware = createMiddleware(routing);

/**
 * Defense-in-depth IP allowlist middleware for apps/admin (paired with Cloudflare WAF on admin.*
 * and the API's own AdminIpAllowlistGuard). Enforced whenever ADMIN_IP_ALLOWLIST is set and
 * non-empty, on pages and on the BFF/session routes alike.
 */
export default function middleware(request: NextRequest) {
  const rawAllowlist = process.env.ADMIN_IP_ALLOWLIST;
  if (rawAllowlist && rawAllowlist.trim().length > 0) {
    const allowlist = parseCsvList(rawAllowlist);
    const forwardedFor = request.headers.get('x-forwarded-for');
    const clientIp =
      forwardedFor?.split(',')[0]?.trim() ??
      request.headers.get('x-real-ip') ??
      '127.0.0.1';

    if (!isIpAllowlisted(clientIp, allowlist)) {
      return NextResponse.json(
        { error: 'Admin access denied: IP not allowlisted' },
        { status: 403 },
      );
    }
  }

  if (request.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.next();
  }
  return intlMiddleware(request);
}

export const config = {
  matcher: ['/', '/(ar|en)/:path*', '/api/bff/:path*', '/api/session/:path*'],
};
