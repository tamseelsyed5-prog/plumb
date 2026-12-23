import { defineConfig } from 'vitest/config';

export default defineConfig({
  // What Vite would fill in for the web app.
  define: { __DEMO__: 'false', __VERSION__: '"test"' },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.{ts,tsx}'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
