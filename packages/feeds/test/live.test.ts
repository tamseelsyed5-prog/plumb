import type {
  AssetClass,
  AssetTick,
  Bar,
  BookSnapshot,
  DerivativesQuote,
  Instrument,
  Liquidation,
  VenueId,
} from '@plumb/core';
import { DAY, VENUES } from '@plumb/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { catalogEntry } from '../src/catalog.ts';
import { FeedError } from '../src/http.ts';
import { type LiveOptions, LiveSource } from '../src/live.ts';
import { parseCoinGeckoGlobal, parseCoinGeckoMarkets } from '../src/sources/coingecko.ts';
import { parseDeribitOptions } from '../src/sources/deribit.ts';
import { parseFearGreed } from '../src/sources/feargreed.ts';
import { instrumentKey, type StreamCodec, type StreamSink, type VenueAdapter } from '../src/venues/types.ts';
import { FakeSocket, instrument, mockFetch } from './helpers.ts';

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** A venue whose wire format is simply `[sink method, ...arguments]`. */
class FakeAdapter implements VenueAdapter {
  readonly id: VenueId;
  list: Instrument[] = [];
  fail: Error | null = null;
  quotes: DerivativesQuote[] = [];
  ticks: AssetTick[] = [];
  restarts = 0;
  constructor(id: VenueId) {
    this.id = id;
  }
  use() {}
  async instruments() {
    if (this.fail) throw this.fail;
    return this.list;
  }
  async bars(): Promise<Bar[]> {
    return [];
  }
  async tickers(kind: 'spot' | 'perp') {
    return this.ticks.filter((t) => t.kind === kind);
  }
  async derivatives() {
    if (this.fail) throw this.fail;
    return this.quotes;
  }
  codec: StreamCodec = {
    route: (r) => ({
      url: `wss://${this.id}`,
      topic: `${r.type}:${'inst' in r && r.inst ? r.inst.symbol : ''}`,
    }),
    frames: (op, topics) => topics.map((t) => `${op} ${t}`),
    reset: () => this.restarts++,
    decode: (m: [keyof StreamSink, ...unknown[]], sink) =>
      (sink[m[0]] as (...a: unknown[]) => void)(...m.slice(1)),
  };
}

function setup(o: Partial<LiveOptions> = {}) {
  const adapters = Object.fromEntries(VENUES.map((v) => [v, new FakeAdapter(v)])) as Record<
    VenueId,
    FakeAdapter
  >;
  const make = (venue: VenueId, kind: 'spot' | 'perp', base = 'BTC', assetClass?: AssetClass) => {
    const key = instrumentKey(venue, kind, base);
    const inst = instrument({ venue, kind, base, symbol: base, key, assetClass });
    adapters[venue].list.push(inst);
    return inst;
  };
  const source = new LiveSource({ adapters, createSocket: FakeSocket.create, ...o });
  const socket = (v: VenueId) => FakeSocket.all.filter((s) => s.url === `wss://${v}`).at(-1)!;
  return { adapters, source, make, socket };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  FakeSocket.all = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tick = (over: Partial<AssetTick>): AssetTick => ({
  base: 'BTC',
  venue: 'binance',
  kind: 'spot',
  price: 1,
  change24h: 0,
  high24h: 1,
  low24h: 1,
  volume24h: 1,
  time: 1,
  ...over,
});
const read = (p: unknown) => (typeof p === 'function' ? p() : p) as BookSnapshot;

describe('LiveSource', () => {
  it('is reachable if any exchange answers, and says so when none does', async () => {
    const { adapters, source } = setup();
    for (const v of VENUES) if (v !== 'okx') adapters[v].fail = new FeedError('network', 'down');
    await expect(source.probe()).resolves.toBeUndefined();
    const dead = setup();
    for (const v of VENUES) dead.adapters[v].fail = new FeedError('network', 'down');
    await expect(dead.source.probe()).rejects.toThrow('No exchange could be reached');
    expect(dead.source.status().every((s) => s.state === 'offline' && s.error === 'down')).toBe(true);
  });

  it('prices an asset from one market only, so it never flips between spot and perpetual', async () => {
    const { source, make, socket } = setup();
    make('binance', 'spot');
    make('binance', 'perp');
    make('binance', 'perp', 'NVDA');
    const seen: string[] = [];
    source.subscribe({ type: 'tickers' }, (p) =>
      seen.push(...(p as AssetTick[]).map((t) => `${t.base}:${t.kind}`)),
    );
    await flush();
    socket('binance').open();
    socket('binance').message([
      'tickers',
      [tick({}), tick({ kind: 'perp' }), tick({ kind: 'perp', base: 'NVDA' })],
    ]);
    expect(seen).toEqual(['BTC:perp', 'NVDA:perp']);
    seen.length = 0;
    socket('binance').message(['tickers', [tick({}), tick({ base: 'PEPE' })]]);
    expect(seen).toEqual(['PEPE:spot']);
  });

  it('uses spot prices when futures cannot be reached', async () => {
    const { source, make, socket } = setup();
    make('binance', 'spot');
    make('binance', 'perp');
    const seen: string[] = [];
    source.subscribe({ type: 'tickers' }, (p) =>
      seen.push(...(p as AssetTick[]).map((t) => `${t.base}:${t.kind}`)),
    );
    await flush();
    socket('binance').open();
    socket('binance').message(['tickers', [tick({})]]);
    expect(seen).toEqual(['BTC:spot']);
  });

  it('says when only half of Binance answers, and asks for the other half again', async () => {
    const { source, make } = setup();
    make('binance', 'spot');
    const only = () => source.status().find((v) => v.venue === 'binance')!.only;
    await source.probe();
    expect(only()).toBe('spot');
    make('binance', 'perp');
    await vi.advanceTimersByTimeAsync(31_000);
    expect((await source.api.instruments({ venue: 'binance' })).map((i) => i.kind)).toEqual(['spot', 'perp']);
    expect(only()).toBeUndefined();
  });

  it('takes prices from others for what Binance does not list or cannot send', async () => {
    const { adapters, source, make, socket } = setup();
    // Its futures are out of reach, and stay so.
    make('binance', 'spot');
    make('okx', 'perp');
    make('okx', 'perp', 'NVDA');
    make('hyperliquid', 'perp', 'NVDA');
    make('hyperliquid', 'perp', 'PURR');
    make('coinbase', 'spot', 'OXT');
    adapters.okx.ticks = [
      tick({ venue: 'okx', kind: 'perp', price: 2 }),
      tick({ venue: 'okx', kind: 'perp', base: 'NVDA', price: 3 }),
    ];
    adapters.hyperliquid.ticks = [
      tick({ venue: 'hyperliquid', kind: 'perp', base: 'NVDA', price: 4 }),
      tick({ venue: 'hyperliquid', kind: 'perp', base: 'PURR', price: 5 }),
    ];
    adapters.coinbase.ticks = [
      tick({ venue: 'coinbase', price: 6 }),
      tick({ venue: 'coinbase', base: 'OXT', price: 7 }),
    ];
    const seen = new Map<string, Set<string>>();
    let updates = 0;
    source.subscribe({ type: 'tickers' }, (p) => {
      for (const t of p as AssetTick[]) {
        seen.set(t.base, (seen.get(t.base) ?? new Set()).add(`${t.venue} ${t.price}`));
        if (t.base === 'NVDA') updates++;
      }
    });
    await flush();
    socket('binance').open();
    for (let s = 0; s < 60; s++) {
      socket('binance').message(['tickers', [tick({})]]);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    // One source each, whoever else has it too.
    expect(Object.fromEntries([...seen].map(([b, from]) => [b, [...from]]))).toEqual({
      BTC: ['binance 1'],
      NVDA: ['okx 3'],
      PURR: ['hyperliquid 5'],
      OXT: ['coinbase 7'],
    });
    // Every few seconds, because nobody sends them.
    expect(updates).toBeGreaterThan(10);
  });

  it('leaves the others alone while Binance sends everything', async () => {
    const { adapters, source, make, socket } = setup();
    make('binance', 'spot');
    make('binance', 'perp');
    make('okx', 'perp');
    adapters.okx.ticks = [tick({ venue: 'okx', kind: 'perp', price: 2 })];
    const asked = vi.spyOn(adapters.okx, 'tickers');
    const seen = new Set<number>();
    source.subscribe({ type: 'tickers' }, (p) => {
      for (const t of p as AssetTick[]) seen.add(t.price);
    });
    await flush();
    socket('binance').open();
    for (let s = 0; s < 60; s++) {
      socket('binance').message(['tickers', [tick({ kind: 'perp' })]]);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect([...seen]).toEqual([1]);
    // Twice a minute, for assets that only they list.
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('falls back to polling another exchange when Binance is silent', async () => {
    const { adapters, source } = setup();
    adapters.binance.fail = new FeedError('blocked', 'refused');
    adapters.okx.ticks = [
      tick({ venue: 'okx', price: 7 }),
      tick({ venue: 'okx', kind: 'perp', price: 8 }),
      tick({ venue: 'okx', kind: 'perp', base: 'HYPE', price: 9 }),
    ];
    const seen: AssetTick[] = [];
    source.subscribe({ type: 'tickers' }, (p) => seen.push(...(p as AssetTick[])));
    await vi.advanceTimersByTimeAsync(7_000);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(seen.map((t) => [t.base, t.price])).toEqual([
      ['BTC', 8],
      ['HYPE', 9],
    ]);
  });

  it('merges venues into one book and hides a venue the moment it disconnects', async () => {
    const { source, make, socket } = setup();
    const a = make('binance', 'perp');
    const b = make('bybit', 'perp');
    let last: unknown;
    const stop = source.subscribe(
      { type: 'book', base: 'BTC', kind: 'perp', venue: 'all', step: 1, depth: 5 },
      (p) => {
        last = p;
      },
    );
    await flush();
    socket('binance').open();
    socket('bybit').open();
    socket('binance').message(['bookSnapshot', a, [[100.4, 1]], [[101.2, 1]], 5]);
    socket('bybit').message(['bookSnapshot', b, [[100.9, 2]], [[101.9, 3]], 6]);
    expect(read(last)).toMatchObject({ venue: 'all', bids: [[100, 3]], asks: [[102, 4]] });
    socket('bybit').close();
    expect(read(last)).toMatchObject({ bids: [[100, 1]], asks: [[102, 1]] });
    stop();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(socket('binance').readyState).toBe(3);
  });

  it('asks for a fresh snapshot when a book crosses', async () => {
    const { adapters, source, make, socket } = setup();
    const a = make('binance', 'perp');
    source.subscribe(
      { type: 'book', base: 'BTC', kind: 'perp', venue: 'binance', step: 1, depth: 5 },
      () => {},
    );
    await flush();
    socket('binance').open();
    socket('binance').message(['bookSnapshot', a, [[100, 1]], [[101, 1]], 5]);
    const before = adapters.binance.restarts;
    socket('binance').message(['bookDelta', a, [[102, 1]], [], 6]);
    expect(adapters.binance.restarts).toBe(before + 1);
    expect(socket('binance').sent.slice(-2)).toEqual(['unsubscribe book:BTC', 'subscribe book:BTC']);
  });

  it('records liquidations once and keeps a history from the start of the session', async () => {
    const { source, make, socket } = setup();
    make('binance', 'perp');
    const seen: Liquidation[] = [];
    source.subscribe({ type: 'liquidations' }, (p) => seen.push(...(p as Liquidation[])));
    await flush();
    socket('binance').open();
    const l = {
      id: 'x',
      time: Date.now(),
      venue: 'binance',
      base: 'BTC',
      side: 'long',
      price: 1,
      notional: 500,
    };
    socket('binance').message(['liquidations', [l]]);
    socket('binance').message(['liquidations', [l]]);
    expect(seen).toHaveLength(1);
    const h = await source.api.liquidationHistory({ base: 'BTC', interval: '1h', limit: 24 });
    expect(h.via).toBe('Recorded in this session');
    expect((await source.api.recentLiquidations()).data).toEqual([l]);
    expect(h.data).toEqual([{ time: Math.floor(Date.now() / 3_600_000) * 3_600_000, long: 500, short: 0 }]);
  });

  it('can tell a calm market from a lost connection', async () => {
    const { source, make, socket } = setup();
    make('binance', 'perp');
    source.subscribe({ type: 'liquidations' }, () => {});
    const minute = 60_000;
    const recorded = async () => {
      const h = await source.api.liquidationHistory({ base: null, interval: '5m', limit: 24 });
      return h.data.map((b) => (Date.now() - b.time) / minute);
    };
    const connected = async (minutes: number) => {
      // Between two attempts there is no line to open, for a random time. This starts one, as coming back online does.
      source.nudge();
      socket('binance').open();
      for (let i = 0; i < minutes * 4; i++) {
        await vi.advanceTimersByTimeAsync(minute / 4);
        socket('binance').message('pong');
      }
    };
    await vi.advanceTimersByTimeAsync(10 * minute);
    expect(await recorded(), 'not connected yet').toEqual([]);
    await connected(11);
    // Nothing was liquidated, and someone was there to notice.
    expect(await recorded()).toEqual([11, 6, 1]);
    socket('binance').close();
    await vi.advanceTimersByTimeAsync(20 * minute);
    await connected(1);
    expect(await recorded()).toEqual([32, 27, 22, 2]);
  });

  it('keeps going when some venues fail and names the ones it used', async () => {
    const { adapters, source } = setup();
    adapters.okx.fail = new FeedError('blocked', 'refused');
    const { via } = await source.api.derivatives();
    expect(via).toBe('Binance, Bybit, Hyperliquid');
  });

  it('estimates market caps from stored supply when CoinGecko is unavailable', async () => {
    vi.useRealTimers();
    mockFetch([['api.coingecko.com', () => new Response('', { status: 429 })]]);
    const { adapters, source, make } = setup();
    make('binance', 'spot');
    make('bybit', 'perp', 'NVDA', 'stock');
    make('bybit', 'perp', 'NEWCO', 'stock');
    adapters.binance.ticks = [
      tick({ price: 50_000 }),
      tick({ base: 'ETH', price: 2_000 }),
      tick({ base: 'UNKNOWN', price: 1 }),
    ];
    adapters.bybit.quotes = [
      {
        base: 'NVDA',
        venue: 'bybit',
        symbol: 'NVDAUSDT',
        markPrice: 150,
        indexPrice: null,
        openInterest: 1,
        fundingRate: 0,
        fundingIntervalHours: 8,
        nextFundingTime: null,
        volume24h: 5,
        change24h: 0.01,
        time: 1,
      },
    ];
    adapters.bybit.quotes.push(
      // A stock the catalog does not know, but the exchange says what it is.
      { ...adapters.bybit.quotes[0]!, base: 'NEWCO', volume24h: 4 },
    );
    const { data, via } = await source.api.universe();
    expect(via).toContain('stored supply');
    expect(data.map((a) => [a.base, a.rank, a.estimated])).toEqual([
      ['BTC', 1, true],
      ['ETH', 2, true],
      ['NVDA', null, undefined],
      ['NEWCO', null, undefined],
    ]);
    expect(data[0]!.marketCap).toBeCloseTo(50_000 * catalogEntry('BTC')!.circulating!, 0);
    expect(data[2]).toMatchObject({ assetClass: 'stock', name: 'NVIDIA', price: 150, marketCap: null });
    expect(data[3]).toMatchObject({ assetClass: 'stock', name: 'NEWCO' });
  }, 15_000);

  it('reads years of closes from the spot market, which is older than the futures', async () => {
    const { source, adapters, make } = setup();
    make('binance', 'perp');
    make('binance', 'spot');
    make('binance', 'perp', 'SOL');
    const asked = vi.fn(
      async (inst: Instrument): Promise<Bar[]> =>
        inst.base === 'BTC'
          ? [0, 1, 3].map((d) => ({ time: d * DAY, open: 1, high: 1, low: 1, close: d + 1, volume: 1 }))
          : [],
    );
    adapters.binance.bars = asked as never;
    const { data, via } = await source.api.dailyCloses({ base: 'BTC' });
    expect(data).toEqual({ first: 0, closes: [1, 2, 2, 4] });
    expect(via).toBe('Binance candles');
    expect(asked.mock.calls[0]![0].kind).toBe('spot');
    await source.api.dailyCloses({ base: 'BTC' });
    expect(asked).toHaveBeenCalledTimes(1);
    await expect(source.api.dailyCloses({ base: 'SOL' })).rejects.toThrow('No exchange has candles for SOL');
  });

  it('reads daily closes from another exchange when Binance does not list the asset or does not answer', async () => {
    const { source, adapters, make } = setup();
    adapters.binance.fail = new FeedError('blocked', 'refused');
    adapters.bybit.fail = new FeedError('blocked', 'refused');
    make('okx', 'perp', 'NVDA');
    adapters.okx.bars = async () => [{ time: DAY, open: 1, high: 1, low: 1, close: 9, volume: 1 }];
    const { data, via } = await source.api.dailyCloses({ base: 'NVDA' });
    expect([data, via]).toEqual([{ first: DAY, closes: [9] }, 'OKX candles']);
    // What went wrong says more than that nothing was found.
    await expect(source.api.dailyCloses({ base: 'NOPE' })).rejects.toThrow('refused');
  });

  describe('the list of assets', () => {
    const coin = (id: string, symbol: string, rank: number | null, more = {}) => ({
      id,
      symbol,
      name: `${id} by CoinGecko`,
      current_price: 100,
      market_cap: 1e9,
      market_cap_rank: rank,
      total_volume: 5,
      price_change_percentage_24h_in_currency: 10,
      price_change_percentage_7d_in_currency: 20,
      ...more,
    });

    it('goes on after the largest coins with everything that trades somewhere', async () => {
      vi.useRealTimers();
      const { calls } = mockFetch([
        [
          'ids=',
          [
            coin('act-i-the-ai-prophecy', 'act', 900, { current_price: 1, market_cap: 7e6 }),
            coin('apple-bstocks-tokenized-stock', 'aaplb', 800, { market_cap: 9e6 }),
          ],
        ],
        ['coins/markets', [coin('bitcoin', 'btc', 1), coin('leo-token', 'leo', 2)]],
      ]);
      const { adapters, source, make } = setup();
      make('binance', 'spot');
      make('binance', 'spot', 'ACT');
      make('binance', 'spot', 'AAPLB', 'stock');
      make('okx', 'perp', 'NVDA', 'stock');
      make('coinbase', 'spot', 'HALTED');
      adapters.binance.ticks = [
        tick({ base: 'ACT', price: 2, change24h: 0.5 }),
        tick({ base: 'AAPLB', price: 250 }),
      ];
      adapters.okx.ticks = [tick({ base: 'NVDA', venue: 'okx', kind: 'perp', price: 150, volume24h: 8 })];
      const first = (await source.api.universe()).data;
      expect(first.map((a) => [a.base, a.name, a.assetClass, a.rank])).toEqual([
        ['BTC', 'Bitcoin', 'crypto', 1],
        ['LEO', 'LEO Token', 'crypto', 2],
        // Nobody waited for the figures of the smaller ones. What does not trade is left out.
        ['NVDA', 'NVIDIA', 'stock', null],
        ['ACT', 'Act I The AI Prophecy', 'crypto', null],
        ['AAPLB', 'Apple (bStocks)', 'stock', null],
      ]);
      // Only what CoinGecko lists, and only once.
      const asked = calls.filter((c) => c.includes('ids=')).map((c) => new URL(c).searchParams.get('ids'));
      expect(asked).toEqual(['act-i-the-ai-prophecy,apple-bstocks-tokenized-stock']);

      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
      const { data } = await source.api.universe();
      expect(data.map((a) => a.base)).toEqual(['BTC', 'LEO', 'AAPLB', 'ACT', 'NVDA']);
      // Rank and longer changes from CoinGecko, price and today's change from the exchange, which is quicker.
      expect(data[3]).toMatchObject({ rank: 900, marketCap: 7e6, change7d: 0.2, price: 2, change24h: 0.5 });
      expect(data[2]).toMatchObject({ rank: null, price: 250 });
      expect(calls.filter((c) => c.includes('ids='))).toHaveLength(1);
    });

    it('does not wait for an exchange that takes too long', async () => {
      mockFetch([['coins/markets', [coin('bitcoin', 'btc', 1)]]]);
      const { adapters, source, make } = setup();
      make('okx', 'perp', 'NVDA', 'stock');
      adapters.bybit.instruments = () => new Promise(() => {});
      const list = source.api.universe();
      await vi.advanceTimersByTimeAsync(4_000);
      expect((await list).data.map((a) => a.base)).toEqual(['BTC']);
    });

    it('decides how much the market as a whole has changed', async () => {
      const global = { total_market_cap: { usd: 5e12 }, market_cap_change_percentage_24h_usd: 0.1 };
      const list = [coin('bitcoin', 'btc', 1), coin('ethereum', 'eth', 2)];
      mockFetch([
        ['/global', { data: global }],
        ['coins/markets', list],
      ]);
      const both = await setup().source.api.global();
      // CoinGecko says 0.1 %, and each of its coins says 10 %.
      expect(both.data.marketCapChange24h).toBeCloseTo(0.1, 12);
      expect(both.data.marketCap).toBe(5e12);

      mockFetch([['coins/markets', list]]);
      const own = await setup().source.api.global();
      expect([own.via, own.data.marketCap, own.data.btcDominance]).toEqual(['CoinGecko', 2e9, 0.5]);

      mockFetch([['/global', { data: global }]]);
      expect((await setup().source.api.global()).data.marketCapChange24h).toBeCloseTo(0.001, 12);
    });
  });

  describe('technical readings', () => {
    const rising = (tf: string, limit: number): Bar[] => {
      const ms = { '1m': 60_000, '1h': 3_600_000, '1d': DAY }[tf]!;
      return Array.from({ length: limit }, (_, i) => {
        return { time: (i + 1) * ms, open: 1, high: 1, low: 1, close: 100 + i, volume: 1 };
      });
    };
    const world = (o?: Partial<LiveOptions>) => {
      const w = setup(o);
      const btc = {
        id: 'bitcoin',
        symbol: 'btc',
        current_price: 1,
        market_cap: 2,
        price_change_percentage_7d_in_currency: 1,
      };
      const dollar = { ...btc, id: 'tether', symbol: 'usdt' };
      mockFetch([['coins/markets', [btc, dollar]]]);
      for (const v of ['binance', 'okx'] as const)
        w.adapters[v].bars = vi.fn(async (_: Instrument, tf: string, r: { limit: number }) =>
          rising(tf, r.limit),
        ) as never;
      w.make('binance', 'spot');
      w.make('binance', 'spot', 'USDT');
      w.make('okx', 'perp', 'NVDA', 'stock');
      w.adapters.okx.ticks = [tick({ base: 'NVDA', venue: 'okx', kind: 'perp', price: 150 })];
      return w;
    };

    it('cover coins, not dollars, and on a server the busiest stocks as well', async () => {
      const browser = await world().source.api.technicals();
      expect(Object.keys(browser.data)).toEqual(['BTC']);
      expect(browser).toMatchObject({ via: 'Binance candles', data: { BTC: { rsi1h: 100 } } });
      // CoinGecko has the changes of its coins.
      expect(browser.data.BTC!.change7d).toBeUndefined();

      const server = await world({ server: true }).source.api.technicals();
      expect(Object.keys(server.data).sort()).toEqual(['BTC', 'NVDA']);
      expect(server.data.NVDA).toMatchObject({
        rsi1d: 100,
        change1h: expect.closeTo(0.6),
        change7d: expect.closeTo(168 / 531),
      });
      expect(server.data.NVDA!.sparkline).toHaveLength(56);
    });

    it('are there for any other asset when someone asks', async () => {
      const { source, adapters } = world();
      const { data, via } = await source.api.assetTechnicals({ base: 'NVDA' });
      expect(via).toBe('OKX candles');
      expect(data).toMatchObject({
        rsi4h: 100,
        change1h: expect.closeTo(0.6),
        change30d: expect.closeTo(30 / 435),
        change1y: expect.closeTo(3.65),
      });
      await source.api.assetTechnicals({ base: 'NVDA' });
      expect(adapters.okx.bars).toHaveBeenCalledTimes(3);
      await expect(source.api.assetTechnicals({ base: 'NOPE' })).rejects.toThrow(
        'No exchange has candles for NOPE',
      );
    });
  });

  it('asks its own server first and stops asking a host that is not one', async () => {
    vi.useRealTimers();
    const body = { data: [{ time: 1, value: 50 }], via: 'server', asOf: 1 };
    mockFetch([['/api/market/fearGreed', body]]);
    const { source } = setup({ remote: '/api/market' });
    expect((await source.api.fearGreed({ days: 30 })).via).toBe('server');

    const { calls } = mockFetch([
      ['/api/market', () => new Response('<!doctype html>')],
      ['alternative.me', { data: [{ value: '40', timestamp: '1551157200' }] }],
    ]);
    const statik = setup({ remote: '/api/market' }).source;
    expect((await statik.api.fearGreed({ days: 1 })).via).toBe('alternative.me');
    await statik.api.fearGreed({ days: 2 });
    expect(calls.filter((c) => c.startsWith('/api')).length).toBe(1);
  });

  it('keeps asking its server for the rest when one answer takes too long', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push(url);
      if (url.startsWith('/api/market/news')) return Response.json({ data: [], via: 'server', asOf: 1 });
      if (url.startsWith('/api')) await new Promise((_, no) => init.signal!.addEventListener('abort', no));
      return Response.json({ data: [{ value: '40', timestamp: '1551157200' }] });
    });
    // AbortSignal.timeout does not follow the fake clock.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const c = new AbortController();
      setTimeout(() => c.abort(), ms);
      return c.signal;
    });
    const { source } = setup({ remote: '/api/market' });
    const slow = source.api.fearGreed({ days: 1 });
    await vi.advanceTimersByTimeAsync(8_000);
    expect((await slow).via).toBe('alternative.me');
    expect((await source.api.news()).via).toBe('server');
    await source.api.fearGreed({ days: 2 });
    expect(calls.filter((c) => c.startsWith('/api/market/fearGreed'))).toHaveLength(1);
    vi.advanceTimersByTime(60_001);
    void source.api.fearGreed({ days: 3 });
    expect(calls.filter((c) => c.startsWith('/api/market/fearGreed'))).toHaveLength(2);
    vi.restoreAllMocks();
  });
});

describe('third-party sources', () => {
  it('reads CoinGecko markets, resolving ticker clashes in favour of the larger asset', () => {
    const row = {
      id: 'bitcoin',
      symbol: 'btc',
      name: 'Bitcoin',
      image: 'https://x/large/btc.png',
      current_price: 70187,
      market_cap: 1381651251183,
      market_cap_rank: 1,
      fully_diluted_valuation: 1474623675796,
      total_volume: 20154184933,
      circulating_supply: 19675987,
      total_supply: 21000000,
      max_supply: 21000000,
      ath: 73738,
      ath_date: '2024-03-14T07:10:36.635Z',
      atl: 67.81,
      atl_date: '2013-07-06T00:00:00.000Z',
      price_change_percentage_24h_in_currency: 3.12502,
      price_change_percentage_1h_in_currency: null,
      sparkline_in_7d: { price: [1, 2, 3, 4, 5, 6, 8.0000001] },
    };
    const [btc, ...rest] = parseCoinGeckoMarkets([
      row,
      { ...row, id: 'fake-btc', market_cap: 5 },
      { ...row, id: 'x', symbol: 'x', current_price: null },
    ]);
    expect(rest).toEqual([]);
    expect(btc).toMatchObject({
      base: 'BTC',
      rank: 1,
      change1h: null,
      sectors: ['Layer 1', 'Store of value'],
      sparkline: [0, 42, 99],
      imageUrl: 'https://x/small/btc.png',
    });
    expect(btc!.change24h).toBeCloseTo(0.0312502, 10);
    expect(btc!.allTimeHighTime).toBe(Date.parse('2024-03-14T07:10:36.635Z'));
  });

  it('gives CoinGecko’s assets the names the exchanges’ markets have here', () => {
    const row = { current_price: 1, market_cap: 1, total_volume: 1 };
    const all = parseCoinGeckoMarkets([
      { ...row, id: 'the-open-network', symbol: 'ton', name: 'Gram (prev. Toncoin)' },
      { ...row, id: 'frax-share', symbol: 'frax', name: 'Frax (prev. FXS)' },
      { ...row, id: 'frax', symbol: 'frax', name: 'Legacy Frax Dollar' },
      { ...row, id: 'nvidia-xstock', symbol: 'nvdax', name: 'NVIDIA xStock' },
      { ...row, id: 'meta-2-2', symbol: 'meta', name: 'MetaDAO' },
      { ...row, id: 'someone-else', symbol: 'sol', name: 'Not Solana' },
    ]);
    expect(all.map((a) => [a.base, a.name, a.assetClass])).toEqual([
      ['GRAM', 'Gram (Toncoin)', 'crypto'],
      ['FRAX', 'Frax', 'crypto'],
      ['LFRAX', 'Legacy Frax Dollar', 'crypto'],
      ['NVDAX', 'NVIDIA xStock', 'stock'],
      ['META.COIN', 'MetaDAO', 'crypto'],
    ]);
  });

  it('reads global totals, options and the fear and greed index', () => {
    const g = parseCoinGeckoGlobal({
      data: {
        active_cryptocurrencies: 13690,
        total_market_cap: { usd: 2e12 },
        total_volume: { usd: 6e10 },
        market_cap_percentage: { btc: 50.4, eth: 14.9 },
        market_cap_change_percentage_24h_usd: 1.72,
        updated_at: 1712512855,
      },
    });
    expect(g).toMatchObject({
      marketCap: 2e12,
      btcDominance: 0.504,
      activeAssets: 13690,
      time: 1712512855000,
    });
    const o = parseDeribitOptions([
      { instrument_name: 'BTC-26MAR27-50000-C', open_interest: 12.5, volume: 3, mark_iv: 55.2 },
      { instrument_name: 'BTC-PERPETUAL', open_interest: 1 },
    ]);
    expect(o).toEqual([
      {
        expiry: Date.UTC(2027, 2, 26, 8),
        strike: 50000,
        type: 'call',
        openInterest: 12.5,
        volume24h: 3,
        markIv: 55.2,
      },
    ]);
    expect(
      parseFearGreed({
        data: [
          { value: '40', timestamp: '1551157200' },
          { value: '47', timestamp: '1551070800' },
        ],
      }),
    ).toEqual([
      { time: 1551070800000, value: 47 },
      { time: 1551157200000, value: 40 },
    ]);
  });
});
