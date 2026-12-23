import { expect, settled, test, toasts } from './support/test.ts';

test('a starred asset joins the watchlist, and can be put back after it is removed', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await page.getByRole('button', { name: 'Add ETH to watchlist' }).click();
  await page.getByLabel('List', { exact: true }).selectOption({ label: 'Watchlist' });
  const rows = page.locator('[role="row"]').filter({ has: page.getByRole('link') });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Ethereum');
  await page.getByRole('button', { name: 'Remove ETH from watchlist' }).click();
  await expect(rows).toHaveCount(0);
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(rows).toHaveCount(1);
  // The list is part of the address, and the star is part of the library.
  await page.reload();
  await expect(rows).toHaveCount(1);
});

test('filters narrow the table and survive a reload', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await page.getByRole('button', { name: 'Filter' }).click();
  await page.getByLabel('Figure').selectOption({ label: 'Market cap' });
  await page.getByLabel('Value').fill('100B');
  await page.getByLabel('Value').press('Enter');
  const active = page.getByRole('list', { name: 'Active filters' });
  await expect(active).toContainText('Market cap');
  const rows = page.locator('[role="row"]').filter({ has: page.getByRole('link') });
  await expect(rows).toHaveCount(3);
  await page.reload();
  await expect(active).toContainText('Market cap');
  await expect(rows).toHaveCount(3);
  await active.getByRole('button').first().click();
  await expect(rows).not.toHaveCount(3);
});

const sorted = (v: readonly number[]) => v.every((x, i) => i === 0 || v[i - 1]! <= x);

test('columns sort in both directions', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  const change = page.getByRole('columnheader', { name: '24h', exact: true });
  const values = async () =>
    (
      await page
        .locator('[role="row"]')
        .filter({ has: page.getByRole('link') })
        .locator('[role="cell"]:nth-child(4)')
        .allInnerTexts()
    )
      .slice(0, 8)
      .map((t) => Number(t.replace('−', '-').replace(/[^\d.-]/g, '')));
  await change.getByRole('button').click();
  await expect(change).toHaveAttribute('aria-sort', 'descending');
  // Prices move while this reads, and rows change places a moment later.
  await expect.poll(async () => sorted((await values()).toReversed())).toBe(true);
  const [highest] = await values();
  await change.getByRole('button').click();
  await expect(change).toHaveAttribute('aria-sort', 'ascending');
  await expect.poll(async () => sorted(await values())).toBe(true);
  expect((await values())[0]).toBeLessThan(highest!);
});

test('the search opens an asset from the keyboard', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('solana');
  await expect(page.getByRole('option').first()).toContainText('SOL');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/(asset|chart)\/SOL/);
});

test('prices keep moving', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  const price = page
    .locator('[role="row"]')
    .filter({ hasText: 'Bitcoin' })
    .first()
    .locator('[role="cell"]')
    .first();
  const first = await price.innerText();
  expect(first).toMatch(/^\d{2,3},\d{3}\.\d{2}$/);
  await expect(price).not.toHaveText(first);
});
