import 'server-only';
import { cookies, headers } from 'next/headers';
import type { AdminProfileDto } from '@gifty/contracts';

export const SESSION_COOKIE = 'gifty_admin_session';

export function apiBaseUrl(): string {
  return (process.env.API_INTERNAL_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
}

export async function readToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export interface ServerResult<T> {
  readonly ok: boolean;
  readonly status: number;
  readonly data: T | null;
}

/**
 * Server-side call to the GIFTY API with the admin session token (never exposed to the browser).
 * The client address is forwarded so the API's admin IP allowlist sees the real caller.
 */
export async function apiGet<T>(path: string): Promise<ServerResult<T>> {
  const token = await readToken();
  const forwardedFor = (await headers()).get('x-forwarded-for');
  try {
    const response = await fetch(`${apiBaseUrl()}${path}`, {
      headers: {
        accept: 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(forwardedFor ? { 'x-forwarded-for': forwardedFor } : {}),
      },
      cache: 'no-store',
    });
    const text = await response.text();
    return { ok: response.ok, status: response.status, data: text && response.ok ? (JSON.parse(text) as T) : null };
  } catch {
    return { ok: false, status: 503, data: null };
  }
}

/** The signed-in company admin, or null when there is no valid (non-idle) admin session. */
export async function getSession(): Promise<AdminProfileDto | null> {
  if (!(await readToken())) {
    return null;
  }
  const result = await apiGet<AdminProfileDto>('/admin/me');
  return result.ok && result.data?.realm === 'company_admin' ? result.data : null;
}

export function can(session: AdminProfileDto, permission: string): boolean {
  return session.permissions.includes(permission);
}
