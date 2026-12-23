import type { Page } from '@playwright/test';
import { expect, settled, test } from './support/test.ts';

// The browser logs every request that fails while there is no connection.
test.use({
  serviceWorkers: 'allow',
  expected: /Failed to load resource|ERR_INTERNET_DISCONNECTED|dynamically imported module/,
});

/** Until the service worker has stored the app. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const { active } = await navigator.serviceWorker.ready;
    if (active?.state !== 'activated')
      await new Promise((done) => active?.addEventListener('statechange', done, { once: true }));
  });

test('opens without a connection after the first visit', async ({ page, context }) => {
  await page.goto('/portfolio');
  await settled(page);
  await stored(page);
  // The chart's code is large, so it is kept on the first use rather than for everyone.
  await page.goto('/chart/BTC');
  await expect(page.locator('.chart-host canvas').first()).toBeVisible();
  await context.setOffline(true);
  for (const [path, seen] of [
    ['/portfolio', 'main h1'],
    ['/', 'main h1'],
    ['/chart/BTC', '.chart-host canvas'],
  ] as const) {
    await page.goto(path);
    await expect(page.locator(seen).first()).toBeVisible();
  }
});

test('says why the chart is missing when it was never opened before', async ({ page, context }) => {
  await page.goto('/');
  await settled(page);
  await stored(page);
  await context.setOffline(true);
  await page.goto('/chart/BTC');
  await expect(
    page.getByRole('heading', { name: 'This page needs a connection the first time' }),
  ).toBeVisible();
});
