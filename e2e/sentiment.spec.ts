import { expect, settled, test } from './support/test.ts';

test('the price of Bitcoin is compared with its long averages', async ({ page }) => {
  await page.goto('/sentiment');
  await settled(page);
  const chart = page.getByRole('region', { name: 'Bitcoin against its long averages' });
  const plot = chart.getByRole('group', { name: /^Bitcoin price with two long averages/ });
  await plot.focus();
  await page.keyboard.press('End');
  for (const line of ['Price', '200-week average', 'Twice the 350-day average'])
    await expect(plot.locator('dt').filter({ hasText: line })).toBeVisible();
  const newest = await plot.locator('dd').first().textContent();

  // The same figures as a table, newest first. The averages begin later than the prices.
  await chart.getByRole('button', { name: 'Show as table' }).click();
  const rows = chart.getByRole('row');
  await expect(rows.nth(1)).toContainText(newest!);
  // Over so many years, a day means little without its year.
  await expect(rows.nth(1)).toContainText(String(new Date().getUTCFullYear()));
  await expect(rows.last()).toContainText('–');

  const past = page.getByRole('region', { name: 'Compared with its own past' });
  await expect(past.getByRole('term')).toHaveText([
    /^Price to 200-day average/,
    /^Price to 2-year average/,
    /^Price to 200-week average/,
    /^Pi cycle/,
    /^AHR999 index/,
  ]);
  await expect(past.getByText(/(er than on \d\d?% of days|est) since 20\d\d$/)).toHaveCount(5);
});
