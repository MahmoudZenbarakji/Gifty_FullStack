import baseConfig from '@gifty/config/eslint/base';

export default [
  ...baseConfig,
  {
    rules: {
      // NestJS emitDecoratorMetadata requires runtime class imports for DI constructor tokens (e.g. Reflector).
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
];
