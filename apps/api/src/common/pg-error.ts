export interface PgErrorInfo {
  readonly code?: string;
  readonly constraint?: string;
  readonly message?: string;
}

/** Digs the PostgreSQL error (SQLSTATE, constraint) out of a possibly wrapped driver error. */
export function pgError(error: unknown): PgErrorInfo {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    const candidate = current as { code?: unknown; constraint?: unknown; message?: unknown; cause?: unknown };
    if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined,
        message: typeof candidate.message === 'string' ? candidate.message : undefined,
      };
    }
    current = candidate.cause;
  }
  return {};
}
