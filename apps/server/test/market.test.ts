import { HOUR, MINUTE } from '@plumb/core';
import { FeedError, LiquidationLog } from '@plumb/feeds';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { tables } from '../src/db/index.ts';
import { liquidationHistory } from '../src/market/history.ts';
import { assetsIn, loadNews, parseFeed, parseFeeds } from '../src/market/news.ts';
import { LiquidationRecorder } from '../src/market/recorder.ts';
import { createTestServer, FakeSource, type TestServer, until } from './support.ts';

let s: TestServer;
beforeAll(async () => {
  s = await createTestServer();
});
afterAll(() => s.close());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const NOW = Math.floor(Date.now() / HOUR) * HOUR + 7 * MINUTE;
const liq = (id: string, base: string, side: 'long' | 'short', notional: number, time: number) =>
  ({ id, base, side, notional, time, venue: 'binance', price: 1, size: notional }) as const;

describe('liquidation recorder', () => {
  it('saves totals, reads them back after a restart, and adds to them', async () => {
    const run = async (items: ReturnType<typeof liq>[]) => {
      const log = new LiquidationLog();
      const r = new LiquidationRecorder({ db: s.db, source: new FakeSource(), log });
      r.start();
      // It reads what is stored before it starts to record.
      await new Promise((done) => setTimeout(done, 60));
      log.add(items);
      await r.stop();
    };
    vi.useFakeTimers({ toFake: ['Date'], now: NOW - HOUR });
    await run([
      liq('0', 'ETH', 'long', 1e6, NOW - 2 * HOUR),
      liq('1', 'ETH', 'long', 7, NOW - HOUR),
      liq('2', 'BTC', 'long', 60, NOW - HOUR),
    ]);
    vi.setSystemTime(NOW);
    await run([liq('3', 'BTC', 'long', 40, NOW), liq('4', 'BTC', 'short', 50, NOW)]);
    // The last one is reported an hour late.
    await run([liq('5', 'BTC', 'long', 11, NOW), liq('6', 'BTC', 'long', 3, NOW - HOUR)]);
    const btc = await liquidationHistory(s.db, { base: 'BTC', interval: '1h', limit: 3 }, NOW);
    expect(btc.data.map((b) => [b.long, b.short])).toEqual([
      [63, 0],
      [51, 50],
    ]);
    const all = await liquidationHistory(s.db, { base: null, interval: '1h', limit: 3 }, NOW);
    expect(all.data.map((b) => b.long)).toEqual([70, 51]);
    expect(all.since).toBe(Math.floor((NOW - HOUR) / (5 * MINUTE)) * 5 * MINUTE);
  });

  it('leaves out the hours in which it was off', async () => {
    const m = await createTestServer();
    try {
      const at = (hours: number, base: string, long = 0) => ({
        base,
        long,
        short: 0,
        time: NOW - 7 * MINUTE - hours * HOUR,
      });
      await m.db.insert(tables.liquidationBucket).values([
        at(5, LiquidationLog.LISTENING),
        at(5, 'ETH', 3),
        at(4, LiquidationLog.LISTENING),
        // Should not be there, and does not count.
        at(2, 'ETH', 100),
        at(0, LiquidationLog.LISTENING),
      ]);
      const hours = async (base: string | null) => {
        const h = await liquidationHistory(m.db, { base, interval: '1h', limit: 24 }, NOW);
        expect(h.since).toBe(NOW - 7 * MINUTE - 5 * HOUR);
        return h.data.map((b) => [(NOW - 7 * MINUTE - b.time) / HOUR, b.long]);
      };
      const right = [
        [5, 3],
        [4, 0],
        [0, 0],
      ];
      expect(await hours(null)).toEqual(right);
      expect(await hours('ETH')).toEqual(right);
      expect((await hours('BTC')).map((b) => b[1])).toEqual([0, 0, 0]);
    } finally {
      await m.close();
    }
  });

  it('records nothing when it cannot read what is stored', async () => {
    const log = new LiquidationLog();
    const source = new FakeSource();
    const subscribe = vi.spyOn(source, 'subscribe');
    const broken = {
      select: () => {
        throw new Error('database is away');
      },
    } as never;
    new LiquidationRecorder({ db: broken, source, log }).start();
    await new Promise((r) => setTimeout(r, 20));
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('refuses while nothing is being recorded, because zeros would read as a calm market', async () => {
    const m = await createTestServer();
    const ask = () => m.browser().get('/api/market/liquidationHistory?base=&interval=5m&limit=12');
    try {
      expect((await ask()).status).toBe(502);
      const heard = (ago: number) =>
        m.db
          .insert(tables.liquidationBucket)
          .values({ base: LiquidationLog.LISTENING, long: 0, short: 0, time: Date.now() - ago });
      await heard(3 * HOUR);
      expect((await ask()).status).toBe(502);
      await heard(5 * MINUTE);
      expect((await ask()).status).toBe(200);
    } finally {
      await m.close();
    }
  });
});

describe('market snapshots', () => {
  it('come with a lifetime for caches', async () => {
    s.source.api = {
      ...s.source.api,
      universe: async () => ({ data: [{ base: 'BTC' }], via: 'test', asOf: 1 }),
    } as never;
    const r = await s.browser().get('/api/market/universe');
    expect(r.data).toEqual({ data: [{ base: 'BTC' }], via: 'test', asOf: 1 });
    expect(r.headers.get('cache-control')).toBe('public, max-age=30');
  });
  it('say so when the source fails, so the app can ask it directly', async () => {
    s.source.api = {
      ...s.source.api,
      global: async () => {
        throw new FeedError('network', 'Could not reach api.coingecko.com');
      },
    } as never;
    const r = await s.browser().get('/api/market/global');
    expect([r.status, r.data.error.message]).toEqual([502, 'Could not reach api.coingecko.com']);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
  it('hand on the latest liquidations, which nobody can ask an exchange for', async () => {
    const data = [liq('1', 'BTC', 'long', 10, NOW)];
    s.source.api = {
      ...s.source.api,
      recentLiquidations: async () => ({ data, via: 'test', asOf: 1 }),
    } as never;
    expect((await s.browser().get('/api/market/recentLiquidations')).data.data).toEqual(data);
  });
  it('exist for assets with unusual names', async () => {
    const asked: string[] = [];
    s.source.api = {
      ...s.source.api,
      dailyCloses: async ({ base }: { base: string }) => {
        asked.push(base);
        return { data: { first: 0, closes: [] }, via: 'test', asOf: 1 };
      },
      assetTechnicals: async ({ base }: { base: string }) => {
        asked.push(base);
        return { data: {}, via: 'test', asOf: 1 };
      },
    } as never;
    for (const method of ['dailyCloses', 'assetTechnicals'])
      for (const base of ['QNT.STOCK', '币安人生']) {
        const path = `/api/market/${method}?base=${encodeURIComponent(base)}`;
        expect((await s.browser().get(path)).status, path).toBe(200);
      }
    expect(asked).toEqual(['QNT.STOCK', '币安人生', 'QNT.STOCK', '币安人生']);
  });
  it('reject questions that make no sense', async () => {
    const b = s.browser();
    for (const path of [
      'options',
      'options?base=<b>',
      'fearGreed?days=0',
      'dailyCloses',
      'dailyCloses?base=../BTC',
      'assetTechnicals',
      'liquidationHistory?base=BTC&interval=7m&limit=5',
      'liquidationHistory?interval=5m&limit=1e9&base=',
    ])
      expect((await b.get(`/api/market/${path}`)).status, path).toBe(400);
    for (const path of ['bars', 'constructor', '__proto__', 'instruments'])
      expect((await b.get(`/api/market/${path}`)).status, path).toBe(404);
  });
});

describe('news', () => {
  const now = Date.UTC(2026, 0, 2, 12);
  const rss = (items: string) =>
    `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>${items}</channel></rss>`;
  const item = (title: string, link = 'https://n.example/a', date = 'Fri, 02 Jan 2026 10:00:00 GMT') =>
    `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate></item>`;

  it('reads RSS, with and without CDATA', () => {
    const got = parseFeed(
      'N',
      rss(
        item('<![CDATA[Bitcoin tops $100k &amp; keeps going]]>') +
          item('ETH &#8216;up&#8217; <b>5%</b>', 'https://n.example/b'),
      ),
      now,
    );
    expect(got).toEqual([
      {
        id: 'https://n.example/a',
        title: 'Bitcoin tops $100k & keeps going',
        url: 'https://n.example/a',
        source: 'N',
        time: now - 2 * HOUR,
        bases: ['BTC'],
      },
      {
        id: 'https://n.example/b',
        title: 'ETH ‘up’ 5%',
        url: 'https://n.example/b',
        source: 'N',
        time: now - 2 * HOUR,
        bases: ['ETH'],
      },
    ]);
  });
  it('reads Atom', () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">Solana outage</title><link rel="self" href="https://n.example/self"/><link href="https://n.example/s"/><updated>2026-01-02T11:00:00Z</updated></entry></feed>`;
    expect(parseFeed('N', atom, now)).toMatchObject([
      { url: 'https://n.example/s', title: 'Solana outage', bases: ['SOL'] },
    ]);
  });
  it('drops what is old, undated, or not a web address', () => {
    const bad = [
      item('Old', 'https://n.example/1', 'Fri, 26 Dec 2025 10:00:00 GMT'),
      item('No date', 'https://n.example/2', ''),
      item('Script', 'javascript:alert(1)'),
      item('', 'https://n.example/3'),
    ];
    expect(parseFeed('N', rss(bad.join('')), now)).toEqual([]);
    expect(parseFeed('N', 'not xml at all', now)).toEqual([]);
    // A time zone mistake in the feed, not a visit from the future.
    expect(parseFeed('N', rss(item('Soon', undefined, 'Fri, 02 Jan 2026 15:00:00 GMT')), now)[0]!.time).toBe(
      now,
    );
  });
  it('does not expand entities a feed defines for itself', () => {
    const bomb = `<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>${rss(item('&b;'))}`;
    let title = '';
    try {
      title = parseFeed('N', bomb, now)[0]?.title ?? '';
    } catch {
      // Refusing the document is fine too.
    }
    expect(title.length).toBeLessThan(10);
  });
  it('recognizes assets without guessing', () => {
    expect(assetsIn('Bitcoin and Ethereum slide as SOL holds')).toEqual(['SOL', 'BTC', 'ETH']);
    expect(assetsIn('Ethereum Classic hard fork date set')).toEqual(['ETC']);
    expect(assetsIn('Bitcoin Cash rallies while Bitcoin sleeps').sort()).toEqual(['BCH', 'BTC']);
    expect(assetsIn('SEC sues over AI token as US CPI rises')).toEqual([]);
    expect(assetsIn('Optimism returns to markets near the high')).toEqual([]);
    expect(assetsIn('BREAKING: LINK IN BIO')).toEqual([]);
    expect(assetsIn("Dogecoin's rally cools")).toEqual(['DOGE']);
    expect(assetsIn('Just In: The Sky Is Not the Limit, Midnight Deal Is NOT Final')).toEqual([]);
  });
  it('knows the other names headlines use', () => {
    expect(assetsIn('Ether slides 4%')).toEqual(['ETH']);
    expect(assetsIn('Ether.fi raises fees')).toEqual(['ETHFI']);
    expect(assetsIn('Ripple wins, Toncoin and TON holders wait').sort()).toEqual(['GRAM', 'XRP']);
  });
  it('keeps going when one feed is down', async () => {
    vi.stubGlobal('fetch', async (url: string) =>
      url.includes('down')
        ? new Response('', { status: 503 })
        : new Response(rss(item('Fresh', undefined, new Date().toUTCString()))),
    );
    const feeds = parseFeeds('Up|https://up.example/rss, Down|https://down.example/rss, broken');
    expect(feeds.map((f) => f.name)).toEqual(['Up', 'Down']);
    expect(await loadNews(feeds)).toHaveLength(1);
    await expect(loadNews([feeds[1]!])).rejects.toThrow('No news feed');
  });
});

describe('sharing one database', () => {
  it.skipIf(!process.env.TEST_DATABASE_URL)('has one leader at a time, and another takes over', async () => {
    const { openDatabase } = await import('../src/db/index.ts');
    const url = s.databaseUrl;
    const [a, b] = await Promise.all([openDatabase({ url }), openDatabase({ url })]);
    const running = { a: false, b: false };
    const lead = (name: 'a' | 'b', d: typeof a) =>
      d.whileLeader(() => {
        running[name] = true;
        return () => {
          running[name] = false;
        };
      });
    const stopA = lead('a', a);
    await until(() => running.a, 'the first to lead');
    const stopB = lead('b', b);
    await new Promise((r) => setTimeout(r, 300));
    expect(running).toEqual({ a: true, b: false });
    await stopA();
    await stopB();
    const again = lead('b', b);
    await until(() => running.b, 'the second to lead');
    expect(running).toEqual({ a: false, b: true });
    await again();
    await Promise.all([a.close(), b.close()]);
  });
});
