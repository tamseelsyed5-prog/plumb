import { expect, settled, test, toasts } from './support/test.ts';

test('transactions are added, checked, deleted and put back', async ({ page }) => {
  await page.goto('/portfolio');
  await settled(page);
  await page.getByRole('button', { name: 'Add a transaction' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Quantity/).fill('0.5');
  // The market's price is there already. The person paid less.
  await expect(dialog.getByLabel(/^Price/)).toHaveValue(/^\d/);
  await dialog.getByLabel(/^Price/).fill('40000');
  await dialog.getByRole('button', { name: /^(Add|Save)/ }).click();
  await expect(dialog).toBeHidden();
  const entries = page.getByRole('table', { name: 'Transactions' }).locator('tbody tr');
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText('$20,000.00');
  await expect(page.getByRole('table', { name: 'Holdings' })).toContainText('BTC');

  // Selling more than is held cannot be saved.
  await page.getByRole('button', { name: 'Transaction', exact: true }).click();
  await dialog.getByRole('radio', { name: 'Sell' }).click();
  await dialog.getByLabel(/^Quantity/).fill('2');
  await expect(dialog).toContainText('Only 0.5 BTC was held then');
  await page.keyboard.press('Escape');

  await entries.getByRole('button', { name: 'Delete' }).click();
  await expect(entries).toHaveCount(0);
  await toasts(page).getByRole('button', { name: 'Undo' }).click();
  await expect(entries).toHaveCount(1);
  await page.reload();
  await expect(entries).toHaveCount(1);
});

test('a file from another tracker is understood', async ({ page }) => {
  await page.goto('/portfolio');
  await settled(page);
  await page.getByRole('button', { name: 'Import a file' }).click();
  await page
    .getByLabel(/Or paste/)
    .fill('Date,Type,Asset,Amount,Price\n2024-03-01,Buy,BTC,0.2,61000\n2024-04-01,Buy,ETH,3,3300\n');
  await page.getByRole('button', { name: /^(Import|Add) 2/ }).click();
  const entries = page.getByRole('table', { name: 'Transactions' }).locator('tbody tr');
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText('$9,900.00');
  await expect(entries.last()).toContainText('$12,200.00');
});
