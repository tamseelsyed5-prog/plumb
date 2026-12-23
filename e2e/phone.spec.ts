import { expect, settled, test } from './support/test.ts';

test('every section is within two taps', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  const tabs = page.getByRole('navigation', { name: 'Sections' });
  await tabs.getByRole('link', { name: 'Derivatives' }).tap();
  await expect(page).toHaveURL(/\/derivatives$/);
  await tabs.getByRole('button', { name: 'More' }).tap();
  await page.getByRole('dialog', { name: 'More' }).getByRole('link', { name: 'Sentiment' }).tap();
  await expect(page).toHaveURL(/\/sentiment$/);
});

test('a replay starts from the chart menu', async ({ page }) => {
  await page.goto('/chart/BTC');
  await page.locator('.chart-host').getByRole('button', { name: 'More' }).tap();
  await page.getByText('Replay', { exact: true }).filter({ visible: true }).tap();
  const strip = page.getByRole('region', { name: 'Replay' });
  await expect(strip).toContainText(/\d{2}:\d{2}/);
  // It leaves with the chart and comes back with it.
  await page.getByRole('radio', { name: 'Book' }).tap();
  await expect(strip).toHaveCount(0);
  await page.getByRole('radio', { name: 'Chart' }).tap();
  await strip.getByRole('button', { name: 'End replay' }).tap();
  await expect(strip).toHaveCount(0);
});

test('an order is placed from the chart', async ({ page }) => {
  await page.goto('/chart/BTC');
  await page.getByRole('button', { name: /^Buy/ }).tap();
  const sheet = page.getByRole('dialog', { name: 'BTC order' });
  await sheet.getByRole('textbox', { name: /^Size/ }).fill('500');
  await sheet.getByRole('button', { name: 'Buy BTC' }).tap();
  await expect(page.locator('main')).toContainText(/Open\s*1/);
});

test('turned sideways, the chart has the screen to itself', async ({ page }) => {
  const upright = page.viewportSize()!;
  await page.goto('/chart/BTC');
  await page.getByRole('radio', { name: 'Trades' }).tap();
  const tabs = page.getByRole('navigation', { name: 'Sections' });
  await expect(tabs).toBeVisible();

  await page.setViewportSize({ width: upright.height, height: upright.width });
  await expect(tabs).toBeHidden();
  const chart = page.locator('.chart-host');
  await expect
    .poll(async () => ((await chart.boundingBox())?.height ?? 0) / upright.width)
    .toBeGreaterThan(0.75);
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Simulated data' })).toBeVisible();
  await main.getByRole('button', { name: 'Sell', exact: true }).tap();
  await expect(page.getByRole('dialog', { name: 'BTC order' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Turned back, everything is where it was.
  await page.setViewportSize(upright);
  await expect(tabs).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Trades' })).toBeChecked();
});
