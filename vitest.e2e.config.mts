import { defineConfig } from 'vitest/config';

// GUI smoke tests: launch the built Electron app with an isolated data dir.
export default defineConfig({
  test: {
    include: ['tests/e2e/**/*.test.ts'],
    environment: 'node',
    testTimeout: 90_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
