import { describe, expect, it } from 'vitest';
import { APPEND_ONLY_TABLES, runtimeGrantStatements } from '../runtime-grants';

describe('runtime role grants', () => {
  it('revokes UPDATE and DELETE on every append-only table', () => {
    const statements = runtimeGrantStatements('gifty_app');
    for (const table of APPEND_ONLY_TABLES) {
      expect(statements).toContain(`REVOKE UPDATE, DELETE ON TABLE public.${table} FROM "gifty_app"`);
    }
    expect(statements.some((s) => s.startsWith('REVOKE TRUNCATE'))).toBe(true);
    expect(statements.some((s) => /GRANT .*CREATE/.test(s))).toBe(false);
  });

  it('rejects role names that could inject SQL', () => {
    expect(() => runtimeGrantStatements('gifty_app"; DROP TABLE users; --')).toThrow(/Invalid runtime role/);
    expect(() => runtimeGrantStatements('Gifty App')).toThrow(/Invalid runtime role/);
  });
});
