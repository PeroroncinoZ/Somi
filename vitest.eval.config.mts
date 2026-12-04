import { defineConfig } from 'vitest/config';

// Opt-in evals against the real model (`npm run eval:routing`). Never part of `npm test`:
// they cost tokens, need ANTHROPIC_API_KEY in your shell, and their results vary run to run.
export default defineConfig({
  test: {
    include: ['tests/eval/**/*.eval.ts'],
    environment: 'node',
    testTimeout: 20 * 60_000,
  },
});
