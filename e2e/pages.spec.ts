import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { livedIn } from './support/library.ts';
import { expect, settled, test } from './support/test.ts';

const PAGES = [
  '/',
  '/?view=technicals',
  '/asset/ETH',
  '/chart/BTC',
  '/derivatives',
  '/derivatives/funding',
  '/derivatives/open-interest',
  '/derivatives/liquidations',
  '/derivatives/long-short',
  '/derivatives/options',
  '/sentiment',
  '/portfolio',
  '/portfolio/practice',
  '/alerts',
  '/pulse',
  '/settings',
  '/plans',
  '/account',
  '/account/new',
  '/no-such-page',
];

async function accessibility(page: Page, rules?: string[]) {
  const axe = new AxeBuilder({ page })
    // The chart engine draws its own toolbar.
    .exclude('.chart-host');
  if (rules) axe.withRules(rules);
  else axe.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']);
  const { violations } = await axe.analyze();
  return violations.flatMap((v) =>
    v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}: ${[...n.any, ...n.all, ...n.none][0]?.message}`),
  );
}

async function check(page: Page) {
  await settled(page);
  // Rows far below the screen get their colors when someone scrolls near them. Here they are all looked at.
  await page.addStyleTag({ content: '* { content-visibility: visible !important }' });
  const { wide, room } = await page.evaluate(() => ({
    wide: document.documentElement.scrollWidth,
    room: document.documentElement.clientWidth,
  }));
  expect(wide, 'the page scrolls sideways').toBeLessThanOrEqual(room);

  expect(await accessibility(page), 'accessibility').toEqual([]);
  // The other theme and the other two pairs of price colors change nothing but colors.
  for (const [theme, price] of [
    ['light', 'default'],
    ['light', 'accessible'],
    ['dark', 'accessible'],
  ] as const) {
    await page.evaluate(
      async ([t, p]) => {
        Object.assign(document.documentElement.dataset, { theme: t, price: p });
        // Colors change over a frame or two, even without animations.
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      },
      [theme, price] as const,
    );
    expect(await accessibility(page, ['color-contrast']), `contrast, ${theme} ${price}`).toEqual([]);
  }
}

for (const path of PAGES) {
  test(`${path} works, fits and is accessible`, async ({ page }) => {
    await page.goto(path);
    await check(page);
  });
}

// Pages for a person's own things are mostly empty on a first visit, which would hide their problems.
for (const path of ['/portfolio', '/portfolio/practice', '/alerts', '/chart/BTC', '/pulse']) {
  test(`${path} works after some use`, async ({ page, context }) => {
    await livedIn(context);
    await page.goto(path);
    if (path === '/portfolio') await expect(page.locator('main')).toContainText('DOGE');
    if (path === '/alerts') await expect(page.locator('main')).toContainText('Time to look again');
    await check(page);
  });
}
