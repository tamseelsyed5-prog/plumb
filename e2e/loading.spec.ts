import type { Page } from '@playwright/test';
import { expect, settled, test } from './support/test.ts';

/** Keeps back the files that match until they are let go. */
async function hold(page: Page, files: RegExp): Promise<() => void> {
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route(files, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

test('the start page stays light', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  const files = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((e) => ({ name: e.name, size: (e as PerformanceResourceTiming).encodedBodySize })),
  );
  expect(files.filter((f) => f.name.includes('/engine-'))).toEqual([]);
  expect(files.reduce((s, f) => s + f.size, 0) / 1024).toBeLessThan(330);
});

for (const [path, files] of [
  ['/', ['markets', 'table']],
  ['/asset/ETH', ['asset']],
  ['/chart/BTC', ['chart', 'workspace', 'engine']],
  ['/admin/people', ['people']],
] as const)
  test(`the code of ${path} is asked for before the app runs`, async ({ page }) => {
    const release = await hold(page, /\/assets\/index-[^/]+\.js$/);
    const asked = files.map((f) => page.waitForRequest(new RegExp(`/assets/${f}-[^/]+\\.js$`)));
    await page.goto(path, { waitUntil: 'commit' });
    await Promise.all(asked);
    release();
    await expect(page.locator('main h1').first()).toBeVisible();
  });

test('the navigation answers at once, and the old page stays until the new one is here', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  const release = await hold(page, /\/assets\/sentiment-/);
  const link = page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Sentiment' });
  await link.click();
  await expect(link).toHaveAttribute('data-active', 'true');
  await expect(page.getByRole('row', { name: /Bitcoin/ }).first()).toBeVisible();
  release();
  await expect(page.getByRole('heading', { name: /^Traders are/ })).toBeVisible();
});

test('prices, the book and the buttons do not wait for the chart engine', async ({ page }) => {
  const release = await hold(page, /\/assets\/engine-/);
  await page.goto('/chart/BTC');
  await expect(page.getByText('Loading the chart')).toBeVisible();
  await expect(page.locator('main .tick').first()).toHaveText(/\d/);
  await expect(page.getByText(/\d+% bids within 1%/)).toBeVisible();
  release();
  await expect(page.locator('.chart-host canvas').first()).toBeVisible();
  await expect(page.getByText('Loading the chart')).toHaveCount(0);
});
