import 'server-only';
import { cookies } from 'next/headers';
import type { SessionUserDto } from '@gifty/contracts';

export const SESSION_COOKIE = 'gifty_merchant_session';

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

/** Server-side call to the GIFTY API with the staff session token (never exposed to the browser). */
export async function apiGet<T>(path: string): Promise<ServerResult<T>> {
  const token = await readToken();
  try {
    const response = await fetch(`${apiBaseUrl()}${path}`, {
      headers: { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      cache: 'no-store',
    });
    const text = await response.text();
    return { ok: response.ok, status: response.status, data: text && response.ok ? (JSON.parse(text) as T) : null };
  } catch {
    return { ok: false, status: 503, data: null };
  }
}

/** The signed-in merchant staff profile, or null when there is no valid merchant-realm session. */
export async function getSession(): Promise<SessionUserDto | null> {
  if (!(await readToken())) {
    return null;
  }
  const result = await apiGet<SessionUserDto>('/merchant/me');
  return result.ok && result.data?.realm === 'merchant_staff' ? result.data : null;
}
