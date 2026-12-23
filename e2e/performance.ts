import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { type Browser, chromium, devices, type Page } from '@playwright/test';
import { slowLine } from './support/slow-line.ts';

/**
 * Measures the built app: how fast it opens, how evenly it draws while prices stream in, how soon it answers a
 * click meanwhile, and whether memory grows. Prints tables for docs/performance.md.
 *
 *   pnpm build && pnpm perf
 *
 * Nothing else should run on the machine at the same time. Pages are measured one after another for that reason.
 */
const root = `${import.meta.dirname}/..`;
const PORT = 8798;
const base = `http://localhost:${PORT}`;
const WINDOW_MS = Number(process.env.WINDOW_MS ?? 6_000);
/** Lighthouse's idea of an ordinary phone: a quarter of this machine's speed on a slow mobile connection. */
const PHONE = { cpu: 4, latency: 150, down: (1.6 * 1024 * 1024) / 8, up: (0.75 * 1024 * 1024) / 8 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const at = (sorted: readonly number[], q: number) => sorted[Math.floor((sorted.length - 1) * q)] ?? 0;
const table = (head: string[], rows: (string | number)[][]) =>
  console.log([head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n'), '\n');

interface Seen {
  /** Time between frames. */
  frames: number[];
  tasks: number[];
  /** From an input event to the frame that shows its effect. */
  events: number[];
  /** Messages the data worker received per second, and batches it passed on. */
  rate: number;
  batches: number;
  lcp: number;
  shift: number;
}
declare global {
  interface Window {
    seen: Seen;
  }
}

/** Runs in the page before the app does. */
function observe() {
  const seen: Seen = { frames: [], tasks: [], events: [], rate: 0, batches: 0, lcp: 0, shift: 0 };
  window.seen = seen;
  let last = 0;
  const frame = (t: number) => {
    if (last) seen.frames.push(t - last);
    last = t;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const on = (type: string, take: (e: PerformanceEntry) => void, more = {}) =>
    new PerformanceObserver((l) => l.getEntries().forEach(take)).observe({ type, buffered: true, ...more });
  on('longtask', (e) => seen.tasks.push(e.duration));
  on('event', (e) => (e as PerformanceEventTiming).interactionId && seen.events.push(e.duration), {
    durationThreshold: 16,
  });
  on('largest-contentful-paint', (e) => {
    seen.lcp = e.startTime;
  });
  on('layout-shift', (e) => {
    seen.shift += (e as unknown as { value: number }).value;
  });
  const Native = window.Worker;
  window.Worker = class extends Native {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      this.addEventListener('message', ({ data }) => {
        if (data.t === 'batch') seen.batches++;
        if (data.t === 'status')
          seen.rate = data.venues.reduce(
            (s: number, v: { messagesPerSecond: number }) => s + v.messagesPerSecond,
            0,
          );
      });
    }
  };
}

async function open(
  browser: Browser,
  phone = false,
  serviceWorkers: 'allow' | 'block' = 'block',
): Promise<Page> {
  const device = phone ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } };
  const context = await browser.newContext({ ...device, serviceWorkers });
  await context.addInitScript(() => {
    const state = { theme: 'dark', dataMode: 'demo' };
    localStorage.setItem('plumb.settings', JSON.stringify({ state, version: 1 }));
  });
  await context.addInitScript(observe);
  return context.newPage();
}

const READY: Record<string, string> = {
  '/': '[role="row"] a',
  '/chart/BTC': '.chart-host canvas',
  '/derivatives': 'main table, main svg',
};

async function visit(page: Page, origin: string, path: string, phone: boolean): Promise<string[]> {
  if (phone) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: PHONE.cpu });
  }
  const start = Date.now();
  await page.goto(origin + path, { waitUntil: 'commit' });
  await page.locator('main .tick').filter({ hasText: /\d/ }).first().waitFor({ timeout: 60_000 });
  const prices = Date.now() - start;
  await page.locator(READY[path]!).first().waitFor({ timeout: 60_000 });
  await sleep(phone ? 1_500 : 500);
  const { first, bytes } = await page.evaluate(() => ({
    first: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0,
    bytes: [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
      .map((e) => (e as PerformanceResourceTiming).transferSize)
      .reduce((a, b) => a + b, 0),
  }));
  const { lcp, shift } = await page.evaluate(() => window.seen);
  const s = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
  return [s(first), s(prices), s(lcp), shift.toFixed(3), `${Math.round(bytes / 1024)} kB`];
}

async function loading(browser: Browser) {
  const rows: string[][] = [];
  const line = await slowLine(PORT, PHONE);
  for (const phone of [false, true])
    for (const path of ['/', '/chart/BTC']) {
      const origin = phone ? `http://localhost:${line.port}` : base;
      const where = `${path}, ${phone ? 'phone' : 'desktop'}`;
      const page = await open(browser, phone, 'allow');
      rows.push([where, ...(await visit(page, origin, path, phone))]);
      // From here on the service worker answers from what it has stored.
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.goto('about:blank');
      rows.push([`${where}, again`, ...(await visit(page, origin, path, phone))]);
      await page.context().close();
    }
  line.close();
  console.log('### Opening\n');
  table(
    ['Page', 'First content', 'Prices on screen', 'Largest content', 'Layout shift', 'Transferred'],
    rows,
  );
}

/** Share of the main thread in use, from the browser's own bookkeeping. */
async function busy(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const read = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const of = (name: string) => metrics.find((m) => m.name === name)?.value ?? 0;
    return { task: of('TaskDuration'), time: of('Timestamp') };
  };
  const from = await read();
  return async () => {
    const to = await read();
    return (to.task - from.task) / (to.time - from.time);
  };
}

async function running(browser: Browser) {
  const rows: (string | number)[][] = [];
  for (const path of ['/', '/chart/BTC', '/derivatives'])
    for (const stress of [1, 20]) {
      const page = await open(browser);
      await page.goto(`${base}${path}${stress > 1 ? `?stress=${stress}` : ''}`);
      await page.locator(READY[path]!).first().waitFor();
      await sleep(3_000);
      const share = await busy(page);
      await page.evaluate(() => Object.assign(window.seen, { frames: [], tasks: [], batches: 0 }));
      await sleep(WINDOW_MS);
      const used = await share();
      const seen = await page.evaluate(() => window.seen);
      const frames = seen.frames.toSorted((a, b) => a - b);
      const late = frames.filter((f) => f > 25).length / frames.length;
      rows.push([
        `${path}, ×${stress}`,
        Math.round(seen.rate).toLocaleString('en-US'),
        (seen.batches / (WINDOW_MS / 1000)).toFixed(1),
        `${at(frames, 0.5).toFixed(1)} / ${at(frames, 0.95).toFixed(1)} / ${at(frames, 0.99).toFixed(1)} ms`,
        `${(late * 100).toFixed(1)}%`,
        seen.tasks.length ? `${seen.tasks.length}, longest ${Math.max(...seen.tasks).toFixed(0)} ms` : 'none',
        `${(used * 100).toFixed(0)}%`,
      ]);
      await page.context().close();
    }
  console.log('### Streaming\n');
  table(
    [
      'Page, update rate',
      'Messages/s in',
      'Updates/s drawn',
      'Frame time, median / 95% / 99%',
      'Late frames',
      'Tasks over 50 ms',
      'Main thread in use',
    ],
    rows,
  );
}

async function answering(browser: Browser) {
  const rows: (string | number)[][] = [];
  const measure = async (page: Page, what: string, act: () => Promise<void>) => {
    await page.evaluate(() => {
      window.seen.events = [];
    });
    for (let i = 0; i < 6; i++) {
      await act();
      await sleep(250);
    }
    await sleep(300);
    const events = (await page.evaluate(() => window.seen.events)).toSorted((a, b) => a - b);
    // The browser reports nothing below 16 ms.
    rows.push([
      what,
      events.length ? `${at(events, 0.5)} ms` : 'under 16 ms',
      `${events.at(-1) ?? 'under 16'} ms`,
    ]);
  };
  const markets = await open(browser);
  await markets.goto(`${base}/?stress=20`);
  await markets.locator(READY['/']!).first().waitFor();
  await sleep(2_000);
  const head = markets.getByRole('columnheader', { name: '24h', exact: true }).getByRole('button');
  await measure(markets, 'Sort the table', () => head.click());
  await markets.keyboard.press('Control+k');
  await measure(markets, 'Type in the search', () => markets.keyboard.press('s'));
  await markets.context().close();

  const chart = await open(browser);
  await chart.goto(`${base}/chart/BTC?stress=20`);
  await chart.locator(READY['/chart/BTC']!).first().waitFor();
  await sleep(2_500);
  let i = 0;
  const panel = chart.getByRole('complementary', { name: 'Market data and orders' });
  await measure(chart, 'Switch between book and trades', () =>
    panel.getByRole('radio', { name: i++ % 2 ? 'Book' : 'Trades' }).click(),
  );
  await measure(chart, 'Open the timeframes and pick one', async () => {
    await chart.getByRole('button', { name: /^Timeframe/ }).click();
    await chart.getByRole('menuitem', { name: i++ % 2 ? /^4h/ : /^15m/ }).click();
  });
  await chart.context().close();
  console.log('### Answering while updates arrive at 20 times the usual rate\n');
  table(['Action', 'Median', 'Slowest of six'], rows);
}

async function memory(browser: Browser) {
  const page = await open(browser);
  await page.goto(`${base}/chart/BTC?stress=20`);
  await page.locator(READY['/chart/BTC']!).first().waitFor();
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize / 1024 / 1024;
  };
  await sleep(5_000);
  const rows: string[][] = [];
  const first = await heap();
  rows.push(['5 s', `${first.toFixed(1)} MB`]);
  // At this rate, 20 seconds stand for nearly seven minutes.
  for (const seconds of [25, 45]) {
    await sleep(20_000);
    rows.push([`${seconds} s`, `${(await heap()).toFixed(1)} MB`]);
  }
  await page.context().close();
  console.log('### Memory of the chart page at 20 times the usual rate, after collecting garbage\n');
  table(['After', 'In use'], rows);
}

if (!existsSync(`${root}/apps/web/dist/index.html`)) throw new Error('Run "pnpm build" first.');
const server = spawn('node', ['--import', '../../e2e/support/cut-off.ts', 'src/main.ts'], {
  cwd: `${root}/apps/server`,
  stdio: 'ignore',
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(PORT),
    PUBLIC_URL: base,
    DATA_DIR: `${root}/test-results/performance`,
    AUTH_SECRET: 'only-for-tests-0123456789abcdef0123456789',
    BILLING_MODE: 'open',
  },
});
try {
  for (let i = 0; i < 50; i++) {
    if (
      await fetch(`${base}/api/health`).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await sleep(200);
  }
  const browser = await chromium.launch();
  const wanted = process.argv.slice(2);
  for (const [name, part] of Object.entries({ loading, running, answering, memory }))
    if (!wanted.length || wanted.includes(name)) await part(browser);
  await browser.close();
} finally {
  server.kill();
}
