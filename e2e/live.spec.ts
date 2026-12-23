import type { Page } from '@playwright/test';
import { HOUR, type Timeframe, timeframeMs } from '@plumb/core';
import { REST_HOSTS, SOCKET_ORIGINS } from '@plumb/feeds';
import { Exchange } from './support/exchange.ts';
import { test as base, expect, settled, toasts } from './support/test.ts';

/** Live mode, with a process on this machine that speaks for the exchanges. */
const test = base.extend<{ reset: undefined }, { exchange: Exchange }>({
  exchange: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names of fixtures from this pattern.
    async ({}, use) => {
      const exchange = await Exchange.start();
      await use(exchange);
      await exchange.close();
    },
    { scope: 'worker' },
  ],
  launchOptions: [async ({ exchange }, use) => use(exchange.launchOptions), { scope: 'worker' }],
  reset: [
    async ({ exchange }, use) => {
      exchange.status.clear();
      exchange.down.clear();
      exchange.release(...EVERYWHERE);
      await use(undefined);
    },
    { auto: true },
  ],
});

// Two exchanges are never there, and the browser logs every request that fails.
test.use({ dataMode: 'auto', expected: /Failed to load resource|WebSocket connection to/ });

const EVERYWHERE = [...REST_HOSTS, ...SOCKET_ORIGINS.map((o) => new URL(o).hostname)];
const BINANCE = EVERYWHERE.filter((h) => h.includes('binance'));
/** Prices of a candle in the corner of the chart. They are there once candles are. */
const CANDLES = /O\s*\d[\d,.]+\s*H\s*\d/;

const status = (page: Page) =>
  page.getByRole('button', { name: /^(Live|Simulated data|Connecting|Reconnecting)$/ });
const number = (text: string) => Number(text.replace('−', '-').replace(/[^\d.-]/g, ''));

test('prices on screen are the exchange’s', async ({ page, exchange }) => {
  const before = exchange.sent;
  await page.goto('/');
  await settled(page);
  await expect(status(page)).toHaveText('Live');
  for (const [name, asset] of [
    ['Bitcoin', 'BTC'],
    ['Ethereum', 'ETH'],
  ] as const) {
    const cell = page
      .locator('[role="row"]')
      .filter({ hasText: name })
      .first()
      .locator('[role="cell"]')
      .first();
    const off = async () =>
      Math.abs(number(await cell.innerText()) / exchange.market.asset(asset)!.price(Date.now()) - 1);
    await expect.poll(off, `${name} on screen against the exchange`).toBeLessThan(0.0005);
  }
  expect(exchange.sent).toBeGreaterThan(before);

  await status(page).click();
  const menu = page.getByRole('dialog');
  await expect(menu).toContainText(/Binance\s*Live, \d+ msg\/s/);
  await expect(menu).toContainText(/Bybit\s*Unreachable/);
});

test('the chart, the book and the trades come from the exchange', async ({ page, exchange }) => {
  await page.goto('/chart/BTC');
  await expect(page.locator('.chart-host')).toContainText(CANDLES, { timeout: 15_000 });
  await expect(status(page)).toHaveText('Live');
  const desk = page.getByRole('complementary', { name: 'Market data and orders' });
  await expect(desk).toContainText(/\d+% bids within/);
  await desk.getByRole('radio', { name: 'Trades' }).click();
  const latest = desk.getByRole('region', { name: 'Latest trades' }).getByRole('button').first();
  await expect(latest).toBeVisible();
  const traded = number((await latest.innerText()).split('\n')[0]!);
  expect(Math.abs(traded / exchange.market.asset('BTC')!.price(Date.now()) - 1)).toBeLessThan(0.005);
});

test('a large liquidation reaches Pulse, without moving what is being read', async ({ page, exchange }) => {
  const liquidate = (millions: number) => {
    const price = exchange.market.asset('BTC')!.price(Date.now());
    const order = {
      s: 'BTCUSDT',
      S: 'SELL',
      q: `${(millions * 1e6) / price}`,
      p: `${price}`,
      ap: `${price}`,
    };
    const now = Date.now();
    exchange.send('fstream.binance.com', '!forceOrder@arr', {
      e: 'forceOrder',
      E: now,
      o: { ...order, T: now },
    });
  };
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto('/pulse');
  await expect(status(page)).toHaveText('Live');
  const newest = page.getByRole('list', { name: 'Events, newest first' }).getByRole('listitem').first();
  await settled(page);
  await expect(async () => {
    liquidate(61);
    await expect(newest).toContainText('$61.0M', { timeout: 1_000 });
  }).toPass();

  await newest.getByRole('link').scrollIntoViewIfNeeded();
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, 400);
  await expect(newest).not.toBeInViewport({ ratio: 1 });
  liquidate(72);
  const more = page.getByRole('button', { name: /^\d+ new$/ });
  await expect(more).toBeVisible();
  await expect(newest).toContainText('$61.0M');
  await more.click();
  await expect(newest).toContainText('$72.0M');
  await expect(newest).toBeInViewport();
  await expect(more).toHaveCount(0);
});

test('hours in which nobody recorded liquidations are not shown as calm ones', async ({ page }) => {
  await page.route('**/api/market/liquidationHistory?*', (route) => {
    const q = new URL(route.request().url()).searchParams;
    const step = timeframeMs(q.get('interval') as Timeframe);
    const now = Date.now();
    const end = Math.floor(now / step) * step;
    const data = Array.from({ length: Number(q.get('limit')) }, (_, i) => ({
      time: end - (Number(q.get('limit')) - 1 - i) * step,
      long: 1e6,
      short: 2e6,
    }));
    // A server that ran for three hours, was off for five and is back since an hour ago.
    const on = (b: { time: number }) =>
      now - b.time < HOUR || Math.abs(now - b.time - 7.5 * HOUR) < 1.5 * HOUR;
    return route.fulfill({
      json: { data: data.filter(on), via: 'Recorded by this server', asOf: now, since: now - 9 * HOUR },
    });
  });
  await page.goto('/derivatives/liquidations');
  await settled(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    /^\$[\d.]+M liquidated in [34]h( \d+m)? of recording$/,
  );
  await expect(page.locator('main')).toContainText(/Last 4 hours, (\d+m|1h( \d+m)?) recorded/);
  const chart = page.getByRole('group', { name: /^Liquidations, shorts above the line/ });
  await expect(chart.getByText('Not recorded')).toHaveCount(2);
  await chart.focus();
  await page.keyboard.press('Home');
  // In the tooltip and for those who hear it, too.
  await expect(chart.getByText('Not recorded')).toHaveCount(4);
  await page.keyboard.press('End');
  await expect(chart).toContainText(/Shorts\s*\$/);
});

test('options come from Deribit', async ({ page, exchange }) => {
  await page.goto('/derivatives/options');
  await settled(page);
  await expect(status(page)).toHaveText('Live');
  await expect(page.locator('main')).toContainText('Deribit');
  expect(exchange.requests.some((r) => r.startsWith('www.deribit.com/'))).toBe(true);
});

test('years of daily candles arrive for the long averages', async ({ page }) => {
  await page.goto('/sentiment');
  await settled(page);
  const chart = page.getByRole('region', { name: 'Bitcoin against its long averages' });
  await expect(chart).toContainText(/Binance candles, /);
  await expect(chart.getByRole('group')).toBeVisible();
  // The 200-week average alone needs more candles than one answer holds.
  const past = page.getByRole('region', { name: 'Compared with its own past' });
  await expect(past.getByRole('term')).toHaveCount(5);
});

test('where the law keeps Binance away, other exchanges fill in', async ({ page, exchange }) => {
  for (const host of ['api.binance.com', 'fapi.binance.com', 'fstream.binance.com'])
    exchange.status.set(host, 451);
  await page.goto('/chart/BTC');
  await expect(page.locator('.chart-host')).toContainText(CANDLES, { timeout: 15_000 });
  await status(page).click();
  await expect(page.getByRole('dialog')).toContainText(/Binance\s*Live, spot only/);
  await page.goto('/derivatives');
  await settled(page);
  await expect(page.locator('main')).toContainText('on Hyperliquid');
});

test('a slow exchange holds up nobody, and the chart stays where it opened', async ({ page, exchange }) => {
  exchange.hold(...BINANCE);
  await page.goto('/chart/BTC');
  await expect(page.locator('.chart-host')).toContainText(CANDLES, { timeout: 8_000 });
  const market = page.getByRole('button', { name: /Choose another exchange$/ });
  await expect(market).toHaveText(/Hyperliquid/);
  exchange.release(...BINANCE);
  await expect(async () => {
    await page.keyboard.press('Escape');
    await market.click();
    await expect(page.getByRole('menuitemradio')).toContainText(['Binance'], { timeout: 1_000 });
  }).toPass();
  await expect(page).toHaveURL(/market=hyperliquid/);
  await page.getByRole('menuitemradio', { name: 'Binance perpetual' }).click();
  await expect(page.locator('.chart-host')).toContainText('BINANCE');
  await expect(page).toHaveURL(/market=binance/);
});

test('the chart in the menu opens wherever there are candles', async ({ page, exchange }) => {
  // Counts the charts that were ever put on the page, however short their life.
  await page.addInitScript(() => {
    const charts = new Set<Element>();
    new MutationObserver((changes) => {
      for (const node of changes.flatMap((c) => [...c.addedNodes]))
        if (node instanceof Element)
          for (const el of [node, ...node.querySelectorAll('*')])
            if (el.classList.contains('chart-host')) charts.add(el);
      document.documentElement.dataset.charts = String(charts.size);
    }).observe(document, { childList: true, subtree: true });
  });
  for (const host of EVERYWHERE.filter((h) => /binance|bybit|okx/.test(h))) exchange.status.set(host, 451);
  await page.goto('/chart');
  await expect(page.locator('.chart-host')).toContainText(CANDLES, { timeout: 15_000 });
  await expect(page).toHaveURL(/market=hyperliquid/);
  // Those that refuse are asked again now and then. That is no reason to start over.
  await expect(page.locator('html')).toHaveAttribute('data-charts', '1');
  await expect.poll(() => page.evaluate(() => JSON.stringify(localStorage))).toContain('hyperliquid:BTC');
  // The exchange that was open last is away the next time.
  exchange.status.clear();
  exchange.cut('api.hyperliquid.xyz');
  await page.goto('/chart');
  await expect(page.locator('.chart-host')).toContainText(CANDLES, { timeout: 15_000 });
  await expect(page).toHaveURL(/market=binance/);
});

test('an outage is announced and ends by itself', async ({ page, exchange }) => {
  await page.goto('/');
  await settled(page);
  await expect(status(page)).toHaveText('Live');
  exchange.cut(...EVERYWHERE);
  await expect(status(page)).toHaveText('Reconnecting');
  // The last prices stay readable meanwhile.
  await expect(page.locator('[role="row"]').filter({ hasText: 'Bitcoin' }).first()).toBeVisible();
  exchange.restore(...EVERYWHERE);
  await expect(status(page)).toHaveText('Live', { timeout: 15_000 });
  const price = page
    .locator('[role="row"]')
    .filter({ hasText: 'Bitcoin' })
    .first()
    .locator('[role="cell"]')
    .first();
  const last = await price.innerText();
  await expect(price).not.toHaveText(last);
});

test('with no exchange in reach the prices are simulated, and say so', async ({ page, exchange }) => {
  exchange.cut(...EVERYWHERE);
  await page.goto('/');
  await expect(status(page)).toHaveText('Simulated data', { timeout: 20_000 });
  await settled(page);
  await status(page).click();
  await expect(page.getByRole('dialog')).toContainText('These prices are simulated');
  await expect(page.getByRole('dialog')).toContainText('Do not trade on them');
  await page.keyboard.press('Escape');
  exchange.restore(...EVERYWHERE);
  // Real prices replace everything on screen, so the person decides when.
  await toasts(page).getByRole('button', { name: 'Switch to live' }).click({ timeout: 25_000 });
  await expect(status(page)).toHaveText('Live');
});
