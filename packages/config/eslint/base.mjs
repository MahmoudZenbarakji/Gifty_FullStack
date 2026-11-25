import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Shared ESLint 9 flat configuration for TypeScript packages and services.
 */
export function createBaseConfig(extraIgnores = []) {
  return tseslint.config(
    {
      ignores: ['dist/**', '.next/**', 'node_modules/**', 'coverage/**', ...extraIgnores],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
      rules: {
        '@typescript-eslint/no-unused-vars': [
          'error',
          { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
        ],
        '@typescript-eslint/consistent-type-imports': [
          'warn',
          { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
        ],
      },
    },
  );
}

export default createBaseConfig();
