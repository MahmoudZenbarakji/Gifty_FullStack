import type { ApiErrorBody } from './types';

export class GiftyApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiErrorBody | null,
  ) {
    super(
      body
        ? Array.isArray(body.message)
          ? body.message.join(', ')
          : String(body.message)
        : `Request failed with status ${status}`,
    );
  }

  get code(): string | undefined {
    return this.body?.code;
  }
}

export interface ApiRequestOptions {
  readonly method?: 'GET' | 'POST';
  readonly body?: unknown;
  readonly token?: string;
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
}

export interface GiftyApiClientOptions {
  readonly baseUrl: string;
  readonly fetchImpl?: typeof fetch;
}

/** Thin typed fetch wrapper shared by the Next.js apps (server-side only; tokens never reach the browser). */
export function createGiftyApiClient(options: GiftyApiClientOptions) {
  const doFetch = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl.replace(/\/+$/, '');

  async function request<T>(path: string, init: ApiRequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (init.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    if (init.token) {
      headers.authorization = `Bearer ${init.token}`;
    }
    if (init.idempotencyKey) {
      headers['idempotency-key'] = init.idempotencyKey;
    }
    const requestInit = {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      // Next.js extension: never cache authenticated API responses.
      cache: 'no-store',
      signal: init.signal,
    } as RequestInit;
    const response = await doFetch(`${baseUrl}${path}`, requestInit);
    const text = await response.text();
    const parsed = text ? (JSON.parse(text) as unknown) : null;
    if (!response.ok) {
      throw new GiftyApiError(response.status, parsed as ApiErrorBody | null);
    }
    return parsed as T;
  }

  return { request, baseUrl };
}

export type GiftyApiClient = ReturnType<typeof createGiftyApiClient>;
