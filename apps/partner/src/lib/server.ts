import 'server-only';
import { cookies } from 'next/headers';

export const SESSION_COOKIE = 'gifty_partner_session';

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

/** Server-side call to the GIFTY API with the customer's session token (never exposed to the browser). */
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

export interface SessionInfo {
  readonly actorId: string;
  readonly realm: string;
  readonly role: string;
}

export async function getSession(): Promise<SessionInfo | null> {
  if (!(await readToken())) {
    return null;
  }
  const result = await apiGet<{ actor: SessionInfo }>('/auth/me');
  return result.ok && result.data?.actor.realm === 'partner_staff' ? result.data.actor : null;
}
