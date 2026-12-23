import { expect, settled, test, toasts } from './support/test.ts';

test('an alert fires, is written down and rests afterwards', async ({ page }) => {
  await page.goto('/alerts');
  await settled(page);
  await page.getByRole('button', { name: 'New alert' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('When it').selectOption({ value: 'above' });
  await dialog.getByLabel(/^Level/).fill('1');
  await dialog.getByLabel(/^Note/).fill('Far below the market');
  await dialog.getByRole('button', { name: /^(Create|Set)/ }).click();
  await expect(toasts(page)).toContainText(/BTC .*above/i);
  const fired = page.getByRole('region', { name: 'Fired' });
  await expect(fired).toContainText('BTC');
  await page.reload();
  await expect(fired).toContainText('BTC');
});

test('an RSI alert fires from the figures the app gathers by itself', async ({ page }) => {
  await page.goto('/alerts');
  await settled(page);
  await page.getByRole('button', { name: 'New alert' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Figure').selectOption({ label: 'RSI (4h)' });
  await expect(dialog.getByRole('button', { name: /^Now \d/ })).toBeVisible();
  const level = dialog.getByLabel('Level, 0 to 100');
  await level.fill('100');
  await expect(dialog).toContainText('Enter a number between 0 and 100');

  // Nobody trades futures on a stablecoin.
  await dialog.getByLabel('Figure').selectOption({ label: 'Funding (8h)' });
  await dialog.getByLabel('Asset').fill('USDT');
  await expect(dialog).toContainText('No reading for USDT');
  await dialog.getByLabel('Asset').fill('ETH');
  await expect(dialog).not.toContainText('No reading');
  await dialog.getByLabel('Figure').selectOption({ label: 'RSI (4h)' });

  await level.fill('1');
  await dialog.getByLabel('When it').selectOption({ value: 'above' });
  await dialog.getByRole('button', { name: 'Set alert' }).click();
  await expect(page.getByRole('region', { name: 'Fired' })).toContainText('ETH RSI (4h) is above 1. Now ');
});
