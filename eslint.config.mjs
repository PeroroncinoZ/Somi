import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['out/**', 'dist/**', 'release/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mjs}'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // The renderer must never import Node or Electron main-process modules.
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['node:*', 'electron', 'fs', 'child_process', 'path'], message: 'Renderer has no Node access; use the preload API.' },
          { group: ['**/runtime/**', '**/main/**', '**/adapters/**', '**/storage/**'], message: 'Renderer may only import src/shared.' },
        ],
      }],
    },
  },
);
