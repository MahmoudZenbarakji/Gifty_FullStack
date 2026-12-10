import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, apiBaseUrl } from './server';

const UUID = '[0-9a-f-]{36}';
const ALLOWED_GET = new RegExp(
  `^admin/((me|overview|customers|cards|orders|audit-logs|approvals|settlements|settlements/preview|reports/settlements|reports/settlements\\.csv|categories|merchants|partners)|cards/${UUID}|approvals/${UUID}|settlements/${UUID}|settlements/${UUID}/items\\.csv|merchants/${UUID}|partners/${UUID})$`,
);
const ALLOWED_POST = new RegExp(
  `^admin/(cards/search|approvals|approvals/${UUID}/(approve|reject|cancel)|settlements|settlements/${UUID}/(approve|reject|cancel|mark-settled)|categories|merchants|partners|merchants/${UUID}/products|merchants/${UUID}/staff|partners/${UUID}/staff|staff/${UUID}/reset-credentials)$`,
);
const ALLOWED_PATCH = new RegExp(
  `^admin/(categories/${UUID}|merchants/${UUID}|products/${UUID}|partners/${UUID}|staff/${UUID})$`,
);

/**
 * Same-origin check for state-changing calls (on top of the SameSite=Strict cookie). Browsers
 * always send Origin on fetch POSTs; when absent, Fetch Metadata must say same-origin.
 */
function sameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) {
    const site = request.headers.get('sec-fetch-site');
    return site === null || site === 'same-origin';
  }
  try {
    return new URL(origin).host === request.headers.get('host');
  } catch {
    return false;
  }
}

export async function proxyToApi(request: NextRequest, segments: readonly string[]): Promise<Response> {
  const path = segments.join('/');
  const method = request.method.toUpperCase();
  const allowed =
    method === 'GET'
      ? ALLOWED_GET.test(path)
      : method === 'POST'
        ? ALLOWED_POST.test(path)
        : method === 'PATCH'
          ? ALLOWED_PATCH.test(path)
          : false;
  if (!allowed || segments.some((s) => s === '..' || s === '.')) {
    return NextResponse.json({ code: 'NOT_FOUND', message: 'Not found' }, { status: 404 });
  }
  if (method !== 'GET' && !sameOrigin(request)) {
    return NextResponse.json({ code: 'FORBIDDEN', message: 'Cross-origin request blocked' }, { status: 403 });
  }

  const headers: Record<string, string> = { accept: request.headers.get('accept') ?? 'application/json' };
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token) headers.authorization = `Bearer ${token}`;
  const idempotencyKey = request.headers.get('idempotency-key');
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const forwardedFor = request.headers.get('x-forwarded-for');
  if (forwardedFor) headers['x-forwarded-for'] = forwardedFor;
  const body = method === 'GET' ? undefined : await request.text();
  if (body) headers['content-type'] = 'application/json';

  let upstream: Response;
  try {
    upstream = await fetch(`${apiBaseUrl()}/${path}${request.nextUrl.search}`, {
      method,
      headers,
      body: body || undefined,
      cache: 'no-store',
      signal: request.signal,
    });
  } catch {
    return NextResponse.json({ code: 'UPSTREAM_UNAVAILABLE', message: 'Service unavailable' }, { status: 503 });
  }

  const responseHeaders = new Headers();
  responseHeaders.set('content-type', upstream.headers.get('content-type') ?? 'application/json');
  const disposition = upstream.headers.get('content-disposition');
  if (disposition) responseHeaders.set('content-disposition', disposition);
  const truncated = upstream.headers.get('x-report-truncated');
  if (truncated) responseHeaders.set('x-report-truncated', truncated);
  responseHeaders.set('cache-control', 'no-store');
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}
