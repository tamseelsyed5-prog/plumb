import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BinanceAdapter,
  type DepthEvent,
  DepthSync,
  parseBinanceInstruments,
} from '../src/venues/binance.ts';
import { decode, instrument, mockFetch } from './helpers.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const symbol = (over: object = {}) => ({
  symbol: 'BTCUSDT',
  status: 'TRADING',
  contractType: 'PERPETUAL',
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.10' }],
  ...over,
});

describe('instruments', () => {
  it('keeps live perpetuals, including those on stocks, and drops the rest', () => {
    const list = parseBinanceInstruments('perp', {
      symbols: [
        symbol(),
        symbol({ symbol: 'BTCUSDT_270326', contractType: 'CURRENT_QUARTER' }),
        symbol({ symbol: 'NVDAUSDT', baseAsset: 'NVDA', contractType: 'TRADIFI_PERPETUAL' }),
        symbol({ symbol: 'LUNAUSDT', baseAsset: 'LUNA', status: 'SETTLING' }),
        symbol({ symbol: 'ETHBTC', baseAsset: 'ETH', quoteAsset: 'BTC' }),
      ],
    });
    expect(list.map((i) => i.base)).toEqual(['BTC', 'NVDA']);
    expect(list[0]).toMatchObject({ key: 'binance:perp:BTC', tickSize: 0.1, multiplier: 1 });
  });

  it('unscales 1000× listings so their prices match every other venue', () => {
    const [pepe] = parseBinanceInstruments('perp', {
      symbols: [
        symbol({
          symbol: '1000PEPEUSDT',
          baseAsset: '1000PEPE',
          filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.0000100' }],
        }),
      ],
    });
    expect(pepe).toMatchObject({ base: 'PEPE', multiplier: 1000 });
    expect(pepe!.tickSize).toBeCloseTo(1e-8, 15);
    const sink = decode(
      new BinanceAdapter(),
      { type: 'trades', inst: pepe! },
      { e: 'aggTrade', E: 2, s: '1000PEPEUSDT', a: 5, p: '0.0070000', q: '1000', T: 1, m: false },
    );
    expect(sink.tradesSeen[0]!.price).toBeCloseTo(0.000007, 12);
    // Notional is unchanged: 1000 contracts × 0.007 = 1,000,000 PEPE × 0.000007.
    expect(sink.tradesSeen[0]!.size * sink.tradesSeen[0]!.price).toBeCloseTo(7, 9);
  });

  it('prefers the USDT market when an asset has several quotes', () => {
    const list = parseBinanceInstruments('spot', {
      symbols: [
        symbol({ symbol: 'BTCUSDC', quoteAsset: 'USDC' }),
        symbol(),
        symbol({ symbol: 'BTCFDUSD', quoteAsset: 'FDUSD' }),
      ],
    });
    expect(list.map((i) => i.symbol)).toEqual(['BTCUSDT']);
  });
});

describe('stream', () => {
  const adapter = new BinanceAdapter();
  const btc = instrument();
  adapter.use([btc]);

  it('routes futures order books and everything else to their separate endpoints', () => {
    const { codec } = adapter;
    expect(codec.route({ type: 'book', inst: btc })).toEqual({
      url: 'wss://fstream.binance.com/public/ws',
      topic: 'btcusdt@depth@100ms',
    });
    expect(codec.route({ type: 'trades', inst: btc })!.url).toBe('wss://fstream.binance.com/market/ws');
    const spot = instrument({ kind: 'spot', key: 'binance:spot:BTC' });
    expect(codec.route({ type: 'book', inst: spot })!.url).toBe('wss://data-stream.binance.vision/ws');
  });

  it('reads the aggressor from the maker flag', () => {
    const trade = (m: boolean) => ({ e: 'aggTrade', E: 1, s: 'BTCUSDT', a: 1, p: '100', q: '2', T: 1, m });
    const sink = decode(adapter, { type: 'trades', inst: btc }, trade(true), trade(false));
    expect(sink.tradesSeen.map((t) => t.side)).toEqual(['sell', 'buy']);
  });

  it('reads a kline, with taker buys', () => {
    const sink = decode(
      adapter,
      { type: 'bar', inst: btc, tf: '1m' },
      {
        e: 'kline',
        E: 1672515782136,
        s: 'BTCUSDT',
        k: {
          t: 1672515780000,
          T: 1672515839999,
          s: 'BTCUSDT',
          i: '1m',
          o: '10',
          c: '20',
          h: '25',
          l: '5',
          v: '1000',
          x: false,
          V: '500',
        },
      },
    );
    expect(sink.bars).toEqual([
      {
        tf: '1m',
        bar: {
          time: 1672515780000,
          open: 10,
          high: 25,
          low: 5,
          close: 20,
          volume: 1000,
          takerBuyVolume: 500,
        },
      },
    ]);
  });

  it('computes the day change from the mini ticker and skips unknown symbols', () => {
    const sink = decode(adapter, { type: 'tickers', kind: 'perp' }, [
      { e: '24hrMiniTicker', E: 9, s: 'BTCUSDT', c: '110', o: '100', h: '120', l: '90', v: '5', q: '550' },
      { e: '24hrMiniTicker', E: 9, s: 'NOPEUSDT', c: '1', o: '1', h: '1', l: '1', v: '1', q: '1' },
    ]);
    expect(sink.ticks).toHaveLength(1);
    expect(sink.ticks[0]).toMatchObject({
      base: 'BTC',
      price: 110,
      high24h: 120,
      volume24h: 550,
      kind: 'perp',
    });
    expect(sink.ticks[0]!.change24h).toBeCloseTo(0.1, 12);
  });

  it('treats a forced buy as a short being liquidated, at the average price', () => {
    // The example from Binance's documentation.
    const order = {
      s: 'BTCUSDT',
      S: 'BUY',
      o: 'LIMIT',
      f: 'IOC',
      q: '1.437',
      p: '35100.81',
      ap: '34959.70',
      X: 'FILLED',
      l: '1.437',
      z: '1.437',
      T: 1698871323059,
    };
    const sink = decode(
      adapter,
      { type: 'liquidations' },
      { e: 'forceOrder', E: 1698871323061, o: order },
      { e: 'forceOrder', E: 1698871323061, o: { ...order, S: 'SELL' } },
    );
    expect(sink.liqs.map((l) => l.side)).toEqual(['short', 'long']);
    expect(sink.liqs[0]!.price).toBe(34959.7);
    expect(sink.liqs[0]!.notional).toBeCloseTo(34959.7 * 1.437, 6);
  });
});

describe('DepthSync', () => {
  const event = (U: number, u: number, pu = U - 1): DepthEvent => ({
    U,
    u,
    pu,
    b: [[String(u), '1']],
    a: [],
    E: u,
  });
  const flush = () => new Promise((r) => setTimeout(r, 5));

  function setup(spot: boolean, snapshots: number[]) {
    const log: string[] = [];
    let loads = 0;
    const sync = new DepthSync(
      spot,
      async () => ({ lastUpdateId: snapshots[Math.min(loads++, snapshots.length - 1)]!, bids: [], asks: [] }),
      { snapshot: () => log.push('snapshot'), delta: (b) => log.push(b[0]![0]) },
      0,
    );
    return { sync, log, loads: () => loads };
  }

  it('drops events the snapshot already contains and joins on the one that overlaps it', async () => {
    const { sync, log } = setup(false, [105]);
    for (const e of [event(98, 100), event(101, 104), event(105, 108), event(109, 110)]) sync.push(e);
    await flush();
    expect(log).toEqual(['snapshot', '108', '110']);
  });

  it('goes on when a snapshot ends exactly where an event did', async () => {
    const { sync, log, loads } = setup(false, [104]);
    sync.push(event(101, 104));
    await flush();
    sync.push(event(105, 108));
    sync.push(event(109, 110));
    expect(loads()).toBe(1);
    expect(log).toEqual(['snapshot', '104', '108', '110']);
  });

  it('starts over after a gap', async () => {
    const { sync, log, loads } = setup(false, [100, 125]);
    sync.push(event(100, 101));
    await flush();
    sync.push(event(102, 103));
    // 104–119 never arrived.
    sync.push(event(120, 126));
    await flush();
    sync.push(event(127, 128));
    expect(loads()).toBe(2);
    expect(log).toEqual(['snapshot', '101', '103', 'snapshot', '126', '128']);
  });

  it('continues spot books by event id', async () => {
    const { sync, log } = setup(true, [100]);
    sync.push(event(95, 100));
    sync.push(event(101, 103));
    await flush();
    sync.push(event(104, 105));
    expect(log).toEqual(['snapshot', '103', '105']);
  });

  it('retries when the snapshot is older than the stream', async () => {
    const { sync, log, loads } = setup(false, [50, 101]);
    sync.push(event(100, 101));
    await flush();
    sync.push(event(102, 103));
    await flush();
    expect(loads()).toBeGreaterThanOrEqual(2);
    expect(log.at(-1)).toBe('103');
  });
});

describe('requests', () => {
  it('pages candles backwards and returns them oldest first', async () => {
    const all = Array.from({ length: 2100 }, (_, i) => [
      i * 60_000,
      '1',
      '2',
      '0.5',
      '1.5',
      '10',
      0,
      '15',
      3,
      '4',
      '6',
      '0',
    ]);
    const { calls } = mockFetch([
      [
        '/fapi/v1/klines',
        (u: URL) => {
          const end = Number(u.searchParams.get('endTime') ?? Number.POSITIVE_INFINITY);
          return all.filter((k) => (k[0] as number) <= end).slice(-Number(u.searchParams.get('limit')));
        },
      ],
    ]);
    const bars = await new BinanceAdapter().bars(instrument(), '1m', { limit: 2000 });
    expect(calls).toHaveLength(2);
    expect(bars).toHaveLength(2000);
    expect(bars[0]!.time).toBe(100 * 60_000);
    expect(bars.every((b, i) => i === 0 || b.time - bars[i - 1]!.time === 60_000)).toBe(true);
    expect(bars[0]).toMatchObject({ open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, takerBuyVolume: 4 });
  });

  it('asks the main host where the one for market data cannot be reached, and remembers it', async () => {
    const { calls } = mockFetch([
      ['https://data-api.binance.vision', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['https://api.binance.com', [[0, '1', '1', '1', '1', '1', 0, '1', 1, '1', '1', '0']]],
    ]);
    const a = new BinanceAdapter();
    const spot = instrument({ kind: 'spot' });
    await a.bars(spot, '1m', { limit: 1 });
    await a.bars(spot, '1m', { limit: 1 });
    expect(calls.map((c) => new URL(c).host)).toEqual([
      'data-api.binance.vision',
      'api.binance.com',
      'api.binance.com',
    ]);
  });

  it('works with spot only when futures are blocked', async () => {
    mockFetch([
      ['fapi.binance.com', () => new Response('', { status: 451 })],
      ['/api/v3/exchangeInfo', { symbols: [symbol()] }],
    ]);
    expect((await new BinanceAdapter().instruments()).map((i) => i.key)).toEqual(['binance:spot:BTC']);
  });

  it('combines mark price, volume, funding interval and open interest', async () => {
    mockFetch([
      [
        '/fapi/v1/premiumIndex',
        [
          {
            symbol: 'BTCUSDT',
            markPrice: '11793.63',
            indexPrice: '11781.80',
            lastFundingRate: '0.00038246',
            nextFundingTime: 1597392000000,
            time: 1597370495002,
          },
        ],
      ],
      ['/fapi/v1/ticker/24hr', [{ symbol: 'BTCUSDT', priceChangePercent: '-0.159', quoteVolume: '1000000' }]],
      ['/fapi/v1/fundingInfo', [{ symbol: 'BTCUSDT', fundingIntervalHours: 4 }]],
      ['/fapi/v1/openInterest', { symbol: 'BTCUSDT', openInterest: '10659.509', time: 1589437530011 }],
    ]);
    const a = new BinanceAdapter();
    a.use([instrument()]);
    const [q] = await a.derivatives();
    expect(q).toMatchObject({
      markPrice: 11793.63,
      fundingRate: 0.00038246,
      fundingIntervalHours: 4,
      change24h: -0.00159,
    });
    expect(q!.openInterest).toBeCloseTo(10659.509 * 11793.63, 3);
  });
});
