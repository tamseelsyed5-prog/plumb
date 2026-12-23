import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

/**
 * Runs the built app with its real server, on a port and a database of its own. Build first: `pnpm build`.
 * Nothing here reaches the internet, so a run gives the same result everywhere: prices are simulated or come
 * from the stand-in exchange, and the server is cut off.
 */
const PORT = Number(process.env.E2E_PORT ?? 8799);
const baseURL = `http://localhost:${PORT}`;
const root = import.meta.dirname;

if (!existsSync(`${root}/apps/web/dist/index.html`))
  throw new Error('There is no build to test yet. Run "pnpm build" first.');

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 3,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL,
    locale: 'en-US',
    timezoneId: 'UTC',
    // Offline use and updates have tests of their own. Elsewhere every test starts from the server.
    serviceWorkers: 'block',
    contextOptions: { reducedMotion: 'reduce' },
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      testIgnore: 'phone.spec.ts',
    },
    // The rest covers behavior that does not depend on the size of the screen.
    { name: 'phone', use: devices['Pixel 7'], testMatch: ['pages.spec.ts', 'phone.spec.ts'] },
  ],
  webServer: {
    command: 'node --import ../../e2e/support/cut-off.ts src/main.ts',
    cwd: `${root}/apps/server`,
    url: `${baseURL}/api/health`,
    stdout: 'ignore',
    env: {
      NODE_ENV: 'production',
      PORT: String(PORT),
      PUBLIC_URL: baseURL,
      DATA_DIR: `${root}/test-results/server`,
      AUTH_SECRET: 'only-for-tests-0123456789abcdef0123456789',
      BILLING_MODE: 'open',
    },
  },
});
