import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['src/generated/**', 'dist/**'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      // Rule 2: only the outbox may post to Discord. discord.js send helpers are banned outside the REST adapter.
      'no-restricted-syntax': ['error', { selector: "CallExpression[callee.property.name='send'][callee.object.property.name='channel']", message: 'Post through the outbox (core/outbox.ts), never channel.send.' }],
    },
  },
);
