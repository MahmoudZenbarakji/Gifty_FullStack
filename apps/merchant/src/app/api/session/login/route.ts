import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, apiBaseUrl } from '@/lib/server';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== request.headers.get('host')) {
    return NextResponse.json({ code: 'FORBIDDEN', message: 'Cross-origin request blocked' }, { status: 403 });
  }
  const forwardedFor = request.headers.get('x-forwarded-for');
  let upstream: Response;
  try {
    upstream = await fetch(`${apiBaseUrl()}/auth/merchant/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}) },
      body: await request.text(),
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json({ code: 'UPSTREAM_UNAVAILABLE', message: 'Service unavailable' }, { status: 503 });
  }
  const payload = (await upstream.json().catch(() => ({}))) as {
    token?: string;
    expiresAt?: string;
    user?: unknown;
  };
  if (!upstream.ok || !payload.token || !payload.expiresAt) {
    return NextResponse.json(payload, { status: upstream.ok ? 502 : upstream.status });
  }

  const response = NextResponse.json({ user: payload.user });
  response.cookies.set(SESSION_COOKIE, payload.token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: new Date(payload.expiresAt),
  });
  return response;
}
