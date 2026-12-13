import { describe, expect, it } from 'vitest';
import { isSchemaDriftError } from '../common/schema-drift';

describe('isSchemaDriftError', () => {
  it('detects Drizzle-wrapped undefined_table (42P01)', () => {
    const error = Object.assign(new Error('Failed query: select id from catalog_categories'), {
      cause: { code: '42P01', message: 'relation "catalog_categories" does not exist' },
    });
    expect(isSchemaDriftError(error)).toBe(true);
  });

  it('detects Drizzle-wrapped undefined_column (42703)', () => {
    const error = Object.assign(new Error('Failed query: insert into merchants'), {
      cause: { code: '42703', message: 'column "brand_color" of relation "merchants" does not exist' },
    });
    expect(isSchemaDriftError(error)).toBe(true);
  });

  it('ignores other Postgres and plain errors', () => {
    expect(isSchemaDriftError(Object.assign(new Error('unique'), { cause: { code: '23505' } }))).toBe(false);
    expect(isSchemaDriftError(new Error('boom'))).toBe(false);
    expect(isSchemaDriftError(null)).toBe(false);
    expect(isSchemaDriftError({ code: '42P01' })).toBe(true);
  });
});
