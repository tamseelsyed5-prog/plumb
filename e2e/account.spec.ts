import { expect, prepare, settled, test, toasts, watch } from './support/test.ts';

const PASSWORD = 'correct horse battery';
// The browser itself logs answers such as 401. The app handles them.
test.use({ expected: /status of 4\d\d/ });

test('a library follows its owner to another device and goes when the account does', async ({
  page,
  browser,
  problems,
}) => {
  const email = `ada-${Date.now()}@example.com`;
  await page.goto('/');
  await settled(page);
  await page.getByRole('button', { name: 'Add SOL to watchlist' }).click();
  await page.goto('/account/new');
  await page.getByLabel('Name').fill('Ada Example');
  await page.getByLabel('Email').fill(email);
  const password = page.getByLabel('Password', { exact: true });
  await password.pressSequentially('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(password).toBeFocused();
  await expect(password).toHaveJSProperty('validity.tooShort', true);
  await password.fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByLabel('Name')).toHaveValue('Ada Example');

  const second = await browser.newContext({ serviceWorkers: 'block' });
  await prepare(second, { dataMode: 'demo', theme: 'light' });
  const other = await second.newPage();
  watch(other, problems);
  await other.goto('/account');
  await other.getByLabel('Email').fill(email);
  await other.getByLabel('Password', { exact: true }).fill('not the password');
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(other.getByRole('alert')).toBeVisible();
  await other.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(other.getByLabel('Name')).toHaveValue('Ada Example');
  await other.goto('/');
  await expect(other.getByRole('button', { name: 'Remove SOL from watchlist' })).toBeVisible();

  // And back: a change on the second device reaches the first.
  const saved = other.waitForResponse((r) => r.url().endsWith('/api/sync') && r.ok());
  await other.getByRole('button', { name: 'Add ETH to watchlist' }).click();
  await saved;
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Remove ETH from watchlist' })).toBeVisible();
  await second.close();

  await page.goto('/account');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog
    .getByLabel(/password/i)
    .first()
    .fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Delete my account' }).click();
  await expect(toasts(page)).toContainText('Your account is deleted');
  await page.goto('/account');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
});

test('staff pages ask a visitor to sign in, and lead back', async ({ page }) => {
  await page.goto('/admin/people');
  await page.locator('main').getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('next')).toBe('/admin/people');
});
