import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'ai/', 'data/', 'supabase/', 'venv/', '.claude/'] },
  js.configs.recommended,
  {
    files: ['server/**/*.js', 'scripts/**/*.{js,mjs}', 'test/**/*.{js,mjs}', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: globals.node },
  },
  {
    files: ['public/**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: globals.browser },
  },
  {
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
];
