import type { Page } from '@playwright/test';
import { expect, test, toasts } from './support/test.ts';

/** Waits for candles. The engine draws on a canvas, so the figures above the chart have to tell. */
async function openChart(page: Page, path = '/chart/BTC') {
  await page.goto(path);
  await expect(page.locator('.chart-host')).toContainText(/O\s*\d[\d,.]+\s*H\s*\d/, { timeout: 15_000 });
}
const canvas = (page: Page) => page.locator('.chart-host canvas').first();
const dock = (page: Page) => page.getByRole('region', { name: 'Trading panel' });
const desk = (page: Page) => page.getByRole('complementary', { name: 'Market data and orders' });

async function onChart(page: Page, action: string, dy = 200) {
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + 420, box.y + dy, { button: 'right' });
  await page.getByText(action).click();
}

test('candles are drawn and a layout is kept', async ({ page }) => {
  await openChart(page);
  const colors = await canvas(page).evaluate((c: HTMLCanvasElement) => {
    const copy = document.createElement('canvas');
    copy.width = c.width;
    copy.height = c.height;
    const x = copy.getContext('2d')!;
    for (const layer of document.querySelectorAll<HTMLCanvasElement>('.chart-host canvas'))
      if (layer.width === c.width) x.drawImage(layer, 0, 0);
    const { data } = x.getImageData(0, 0, copy.width, copy.height);
    let [up, down] = [0, 0];
    for (let i = 0; i < data.length; i += 4) {
      const [r, g] = [data[i]!, data[i + 1]!];
      if (g > 150 && r < 100) up++;
      if (r > 180 && g < 110) down++;
    }
    return { up, down };
  });
  expect(colors.up).toBeGreaterThan(500);
  expect(colors.down).toBeGreaterThan(500);

  await page.getByRole('button', { name: /My layout/ }).click();
  await page.getByRole('menuitem', { name: 'Save as new layout' }).click();
  await page.getByLabel('Name').fill('Swing');
  await page.getByLabel('Name').press('Enter');
  await expect(page.getByRole('button', { name: /Swing/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: /Swing/ })).toBeVisible();
});

test('a practice position is opened, protected and closed in parts', async ({ page }) => {
  await openChart(page);
  await desk(page).getByRole('radio', { name: 'Market' }).click();
  await page.getByRole('textbox', { name: /^Size/ }).fill('2000');
  await desk(page).getByRole('button', { name: 'Buy BTC' }).click();
  await dock(page)
    .getByRole('button', { name: /^Positions/ })
    .click();
  const position = dock(page).locator('tbody tr').first();
  await expect(position).toContainText('BTC');

  await position.getByRole('button', { name: 'Add exits' }).click();
  await page.getByLabel('Take profit').last().fill('1');
  await expect(page.locator('[data-radix-popper-content-wrapper]')).toContainText(/above/i);
  await page.getByLabel('Take profit').last().fill('900000');
  await page.getByRole('button', { name: 'Save exits' }).click();
  await expect(position).toContainText('900,000');

  await position.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Close half' }).click();
  await position.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Close all' }).click();
  await expect(dock(page)).toContainText('No open positions');
  await dock(page)
    .getByRole('button', { name: /^History/ })
    .click();
  // One trade in, two out.
  await expect(dock(page).locator('tbody tr')).toHaveCount(3);
});

test('an alert set from the chart shows up under Alerts', async ({ page }) => {
  await openChart(page);
  await onChart(page, 'Set an alert at this price');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel(/^Level/)).toHaveValue(/^\d/);
  await dialog.getByRole('button', { name: /^(Create|Set)/ }).click();
  await expect(toasts(page)).toContainText(/Alert set: .*BTC/i);
  await page.getByRole('link', { name: 'Alerts' }).click();
  await expect(page.locator('main')).toContainText('BTC');
});

test('the order book and the other panels fill', async ({ page }) => {
  await openChart(page);
  await expect(desk(page)).toContainText(/\d+% bids within 1%/);
  await desk(page).getByRole('radio', { name: 'Trades' }).click();
  await expect(desk(page).getByRole('region', { name: 'Latest trades' }).getByRole('button')).not.toHaveCount(
    0,
  );
  await desk(page).getByRole('radio', { name: 'Info' }).click();
  await expect(desk(page)).toContainText('Funding by exchange');
});

test('in a small window nothing is cut off or runs into something else', async ({ page }) => {
  await openChart(page);
  for (const [width, height] of [
    [1024, 600],
    [1280, 720],
    [1440, 790],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(desk(page).getByRole('button', { name: 'Buy BTC' })).toBeInViewport({ ratio: 1 });
    // The last row of the book ends above its summary, or above the order form if there is no room for one.
    await expect
      .poll(() =>
        desk(page).evaluate((el) => {
          const rows = el.querySelectorAll('[data-row]');
          const summary = [...el.querySelectorAll('span')]
            .find((e) => /bids within/.test(e.textContent))!
            .parentElement!.getBoundingClientRect();
          const form = el.querySelector('[aria-label="Order"]')!.getBoundingClientRect();
          return [...rows].at(-1)!.getBoundingClientRect().bottom - (summary.height > 1 ? summary : form).top;
        }),
      )
      .toBeLessThanOrEqual(0);
    // A figure above the chart is there in full or not at all.
    const cut = await page
      .locator('dl', { hasText: 'Funding, 8 h' })
      .first()
      .evaluate((list) => {
        const room = list.getBoundingClientRect();
        const boxes = [...list.children].map((e) => e.getBoundingClientRect());
        return boxes.filter((b) => b.top < room.bottom && b.right > room.right + 1).length;
      });
    expect(cut).toBe(0);
  }
});

test('the past is played back while the price above the chart stays live', async ({ page }) => {
  await openChart(page);
  const strip = page.getByRole('region', { name: 'Replay' });
  const moment = strip.getByLabel(/^Replay time/);
  const at = async () => Date.parse(`${await moment.inputValue()}Z`);
  await onChart(page, 'Replay from here');
  await expect(strip).toContainText(/candles until now/);

  const start = await at();
  await strip.getByRole('button', { name: 'Next candle' }).click();
  await expect.poll(at).toBe(start + 3_600_000);
  await strip.getByLabel('Candles per second').selectOption({ label: '10 a second' });
  await strip.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(at).toBeGreaterThan(start + 5 * 3_600_000);
  await strip.getByRole('button', { name: 'Pause' }).click();

  const price = page.locator('header .tick').first();
  const before = await price.innerText();
  await expect(price).not.toHaveText(before);

  // Before the first candle there is nothing to play. It starts where the history does, and says so.
  await moment.fill('2009-01-03T00:00');
  await moment.press('Enter');
  await expect(toasts(page)).toContainText('The history does not reach that far back');
  // Half a day is left, which ends on its own.
  await moment.fill(new Date(Date.now() - 12 * 3_600_000).toISOString().slice(0, 16));
  await strip.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(toasts(page)).toContainText('The replay has caught up with the present');
  await expect(strip).toHaveCount(0);
});

test.describe('with the theme of the device', () => {
  test.use({ theme: 'system', colorScheme: 'dark' });
  test('an open chart changes its colors when morning comes', async ({ page }) => {
    await openChart(page);
    const figure = page.locator('.chart-host .vela-statusline b').first();
    const palette = () =>
      page.evaluate(() =>
        ['--up', '--down'].map((name) => {
          const probe = document.createElement('i');
          probe.style.color = `var(${name})`;
          document.body.append(probe);
          const { color } = getComputedStyle(probe);
          probe.remove();
          return color;
        }),
      );
    const shown = () => figure.evaluate((el) => getComputedStyle(el).color);
    // The engine replaces the figure now and then. One that has just been replaced has no color.
    const dark = await palette();
    await expect.poll(async () => dark.includes(await shown())).toBe(true);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    const light = await palette();
    expect(light).not.toEqual(dark);
    await expect.poll(async () => light.includes(await shown())).toBe(true);
  });
});

test('an address of an asset nobody lists says so', async ({ page }) => {
  await page.goto('/chart/NOTACOIN');
  await expect(page.locator('main')).toContainText('There is no market for NOTACOIN');
});
