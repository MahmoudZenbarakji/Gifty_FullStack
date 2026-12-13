/** Postgres SQLSTATE codes for missing relations / columns (schema behind the API). */
const SCHEMA_DRIFT_SQLSTATES = new Set(['42P01', '42703']);

function pgCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === 'string') return direct;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const nested = (cause as { code?: unknown }).code;
    if (typeof nested === 'string') return nested;
  }
  return undefined;
}

/**
 * Drizzle wraps `pg` failures as `Error` with `cause` holding the Postgres error.
 * Missing tables/columns after a code pull without `pnpm db:migrate` show up as 42P01 / 42703.
 */
export function isSchemaDriftError(error: unknown): boolean {
  const code = pgCode(error);
  return code !== undefined && SCHEMA_DRIFT_SQLSTATES.has(code);
}

export const SCHEMA_OUT_OF_DATE_MESSAGE =
  'Database schema is behind the API. Run pnpm db:migrate (then restart the API).';
