import { type BrowserContext, test as base, expect, type Page } from '@playwright/test';

export { expect };

export interface Options {
  /** Where market data comes from. `demo` is simulated, `auto` tries the exchanges first. */
  dataMode: 'demo' | 'auto' | 'live';
  theme: 'dark' | 'light' | 'system';
  /** Console errors a test brings about on purpose. */
  expected: RegExp | null;
}

/** Settings a person would have chosen earlier on this device. */
export async function prepare(context: BrowserContext, o: Pick<Options, 'dataMode' | 'theme'>) {
  await context.addInitScript((state) => {
    if (!localStorage.getItem('plumb.settings'))
      localStorage.setItem('plumb.settings', JSON.stringify({ state, version: 1 }));
  }, o);
}

/** Collects what a visitor would never see but should not happen either. */
export function watch(page: Page, problems: string[]) {
  page.on('pageerror', (e) => problems.push(`Uncaught: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
}

export const test = base.extend<Options & { problems: string[] }>({
  dataMode: ['demo', { option: true }],
  theme: ['dark', { option: true }],
  expected: [null, { option: true }],
  context: async ({ context, dataMode, theme }, use) => {
    await prepare(context, { dataMode, theme });
    await use(context);
  },
  problems: [
    async ({ page, expected }, use) => {
      const problems: string[] = [];
      watch(page, problems);
      await use(problems);
      expect(
        problems.filter((p) => !expected?.test(p)),
        'errors in the browser console',
      ).toEqual([]);
    },
    { auto: true },
  ],
});

/** Waits until everything on the page has its data. */
export async function settled(page: Page) {
  await expect(page.locator('main h1').first()).toBeVisible();
  await expect(page.locator('main [aria-busy="true"], main .skeleton')).toHaveCount(0);
}

export const toasts = (page: Page) => page.getByRole('region', { name: /Notifications/ });
