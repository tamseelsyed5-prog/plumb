import type { Bar } from '@plumb/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BinanceAdapter, parseBinanceInstruments } from '../src/venues/binance.ts';
import { BybitAdapter, parseBybitInstruments } from '../src/venues/bybit.ts';
import { CoinbaseAdapter, coinbaseSource, parseCoinbaseInstruments } from '../src/venues/coinbase.ts';
import {
  HyperliquidAdapter,
  hyperliquidTick,
  LayeredBook,
  parseHyperliquidInstruments,
} from '../src/venues/hyperliquid.ts';
import { OkxAdapter, parseOkxInstruments } from '../src/venues/okx.ts';
import { decode, instrument, mockFetch, RecordingSink } from './helpers.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Bybit', () => {
  const btc = instrument({ key: 'bybit:perp:BTC', venue: 'bybit' });

  it('takes the scale from the symbol, since baseCoin hides it', () => {
    const row = {
      symbol: 'BTCUSDT',
      contractType: 'LinearPerpetual',
      status: 'Trading',
      baseCoin: 'BTC',
      quoteCoin: 'USDT',
      priceFilter: { tickSize: '0.50' },
    };
    const list = parseBybitInstruments([
      row,
      { ...row, symbol: '1000PEPEUSDT', baseCoin: 'PEPE' },
      { ...row, symbol: 'BTCPERP', quoteCoin: 'USDC' },
      { ...row, symbol: 'BTC-27MAR27', contractType: 'LinearFutures' },
    ]);
    expect(list.map((i) => [i.base, i.multiplier])).toEqual([
      ['BTC', 1],
      ['PEPE', 1000],
    ]);
  });

  it('tells coins from stocks, funds and commodities', () => {
    const row = {
      contractType: 'LinearPerpetual',
      status: 'Trading',
      quoteCoin: 'USDT',
      priceFilter: { tickSize: '0.01' },
    };
    const list = parseBybitInstruments(
      (
        [
          ['BTCUSDT', ''],
          ['NEWUSDT', 'innovation'],
          ['QNTUSDT', 'stock'],
          ['TQQQUSDT', 'ETF'],
          ['XAUUSDT', 'commodity'],
          ['EURUSDUSDT', 'forex'],
        ] as const
      ).map(([symbol, symbolType]) => ({ ...row, symbol, symbolType })),
    );
    expect(list.map((i) => [i.base, i.assetClass])).toEqual([
      ['BTC', undefined],
      ['NEW', undefined],
      ['QNT.STOCK', 'stock'],
      ['TQQQ', 'index'],
      ['XAU', 'commodity'],
      ['EURUSD', 'currency'],
    ]);
  });

  it('tells snapshots from deltas, including the restart marker', () => {
    const data = {
      s: 'BTCUSDT',
      b: [['16493.50', '0.006']],
      a: [['16611.00', '0.029']],
      u: 18521288,
      seq: 7961638724,
    };
    const topic = 'orderbook.200.BTCUSDT';
    const sink = decode(
      new BybitAdapter(),
      { type: 'book', inst: btc },
      { topic, type: 'snapshot', ts: 1672304484978, data },
      { topic, type: 'delta', ts: 1672304484979, data: { ...data, b: [['16493.50', '0']] } },
      { topic, type: 'delta', ts: 1672304484980, data: { ...data, u: 1 } },
    );
    expect(sink.snapshots.map((s) => s.time)).toEqual([1672304484978, 1672304484980]);
    expect(sink.deltas).toEqual([{ bids: [[16493.5, 0]], asks: [[16611, 0.029]], time: 1672304484979 }]);
  });

  it('reads trades and klines', () => {
    const trades = decode(
      new BybitAdapter(),
      { type: 'trades', inst: btc },
      {
        topic: 'publicTrade.BTCUSDT',
        type: 'snapshot',
        ts: 1,
        data: [
          {
            T: 1672304486865,
            s: 'BTCUSDT',
            S: 'Buy',
            v: '0.001',
            p: '16578.50',
            L: 'PlusTick',
            i: '20f43950',
            BT: false,
          },
        ],
      },
    );
    expect(trades.tradesSeen).toEqual([
      { id: 'bybit-20f43950', time: 1672304486865, price: 16578.5, size: 0.001, side: 'buy', venue: 'bybit' },
    ]);
    const bars = decode(
      new BybitAdapter(),
      { type: 'bar', inst: btc, tf: '5m' },
      {
        topic: 'kline.5.BTCUSDT',
        data: [
          {
            start: 1672324800000,
            end: 1672325099999,
            interval: '5',
            open: '16649.5',
            close: '16677',
            high: '16677',
            low: '16608',
            volume: '2.081',
            turnover: '34666.4005',
            confirm: false,
          },
        ],
        ts: 1,
        type: 'snapshot',
      },
    );
    expect(bars.bars[0]!.bar).toEqual({
      time: 1672324800000,
      open: 16649.5,
      high: 16677,
      low: 16608,
      close: 16677,
      volume: 2.081,
    });
  });

  it('reads a liquidated long from "Buy", which is the position side here', () => {
    const sink = decode(
      new BybitAdapter(),
      { type: 'liquidations', inst: btc },
      {
        topic: 'allLiquidation.BTCUSDT',
        type: 'snapshot',
        ts: 2,
        data: [
          { T: 1, s: 'BTCUSDT', S: 'Buy', v: '2', p: '100' },
          { T: 1, s: 'BTCUSDT', S: 'Sell', v: '3', p: '100' },
        ],
      },
    );
    expect(sink.liqs.map((l) => [l.side, l.notional])).toEqual([
      ['long', 200],
      ['short', 300],
    ]);
  });

  it('splits subscriptions into requests of ten', () => {
    const frames = new BybitAdapter().codec.frames(
      'subscribe',
      Array.from({ length: 23 }, (_, i) => `t${i}`),
    );
    expect(frames.map((f) => JSON.parse(f).args.length)).toEqual([10, 10, 3]);
  });

  it('turns an error code in a successful response into a failure', async () => {
    mockFetch([['/tickers', { retCode: 10001, retMsg: 'params error', result: {} }]]);
    await expect(new BybitAdapter().tickers('perp')).rejects.toThrow('params error');
  });

  it('prices open interest history with the close at each point', async () => {
    const H = 3_600_000;
    mockFetch([
      [
        '/open-interest',
        {
          retCode: 0,
          result: {
            list: [
              { openInterest: '20', timestamp: String(3 * H) },
              { openInterest: '10', timestamp: String(2 * H) },
            ],
            nextPageCursor: '',
          },
        },
      ],
      [
        '/kline',
        {
          retCode: 0,
          result: {
            list: [
              [String(2 * H), '110', '120', '100', '115', '1', '1'],
              [String(H), '100', '120', '90', '110', '1', '1'],
            ],
          },
        },
      ],
    ]);
    const points = await new BybitAdapter().openInterestHistory(btc, '1h', 2);
    expect(points).toEqual([
      { time: 2 * H, value: 10 * 110 },
      { time: 3 * H, value: 20 * 115 },
    ]);
  });
});

it('Binance keeps its perpetuals on stocks apart from coins', () => {
  const row = {
    status: 'TRADING',
    contractType: 'PERPETUAL',
    quoteAsset: 'USDT',
    filters: [{ filterType: 'PRICE_FILTER', tickSize: '0.10' }],
  };
  const other = { ...row, contractType: 'TRADIFI_PERPETUAL' };
  const list = parseBinanceInstruments('perp', {
    symbols: [
      { ...row, symbol: 'BTCUSDT', baseAsset: 'BTC', underlyingType: 'COIN' },
      { ...other, symbol: 'TSLAUSDT', baseAsset: 'TSLA', underlyingType: 'EQUITY' },
      { ...other, symbol: 'XAUUSDT', baseAsset: 'XAU', underlyingType: 'COMMODITY' },
    ],
  });
  expect(list.map((i) => [i.key, i.assetClass])).toEqual([
    ['binance:perp:BTC', undefined],
    ['binance:perp:TSLA', 'stock'],
    ['binance:perp:XAU', 'commodity'],
  ]);
});

describe('OKX', () => {
  const row = {
    instId: 'BTC-USDT-SWAP',
    instCategory: '1',
    instType: 'SWAP',
    ctType: 'linear',
    ctVal: '0.01',
    ctMult: '1',
    ctValCcy: 'BTC',
    settleCcy: 'USDT',
    state: 'live',
    tickSz: '0.1',
  };
  const [btc] = parseOkxInstruments([row]);

  it('converts contracts to coins', () => {
    expect(
      parseOkxInstruments([row, { ...row, instId: 'BTC-USD-SWAP', ctType: 'inverse', settleCcy: 'BTC' }]),
    ).toHaveLength(1);
    expect(btc).toMatchObject({ key: 'okx:perp:BTC', contractSize: 0.01 });
    const sink = decode(
      new OkxAdapter(),
      { type: 'trades', inst: btc! },
      {
        arg: { channel: 'trades', instId: 'BTC-USDT-SWAP' },
        data: [
          {
            instId: 'BTC-USDT-SWAP',
            tradeId: '216970876',
            px: '31684.5',
            sz: '150',
            side: 'buy',
            ts: '1626531038288',
          },
        ],
      },
    );
    expect(sink.tradesSeen[0]).toMatchObject({ price: 31684.5, size: 1.5, side: 'buy', time: 1626531038288 });
  });

  it('gives each price to the market it belongs to', async () => {
    const list = [
      row,
      { ...row, instId: 'QNT-USDT-SWAP' },
      { ...row, instId: 'XCU-USDT-SWAP', instCategory: '4' },
      { ...row, instId: 'NVDA-USDT-SWAP', instCategory: '3' },
    ];
    const ticker = (instId: string, last: string) => ({
      instId,
      last,
      open24h: last,
      volCcy24h: '1',
      ts: '1',
    });
    mockFetch([
      ['/public/instruments', { code: '0', data: list }],
      [
        '/market/tickers?instType=SWAP',
        {
          code: '0',
          data: [
            ticker('QNT-USDT-SWAP', '118'),
            ticker('XCU-USDT-SWAP', '5.4'),
            // No longer in the list of markets, so nobody can say what it is.
            ticker('GONE-USDT-SWAP', '1'),
            ticker('NVDA-USD-SWAP', '1'),
          ],
        },
      ],
      ['/market/tickers?instType=SPOT', { code: '0', data: [ticker('TON-USDT', '0.72')] }],
    ]);
    const a = new OkxAdapter();
    expect((await a.instruments()).map((i) => [i.base, i.assetClass])).toEqual([
      ['BTC', undefined],
      ['QNT', undefined],
      ['COPPER', 'commodity'],
      ['NVDA', 'stock'],
    ]);
    expect((await a.tickers('perp')).map((t) => [t.base, t.price])).toEqual([
      ['QNT', 118],
      ['COPPER', 5.4],
    ]);
    expect((await a.tickers('spot')).map((t) => [t.base, t.price])).toEqual([['GRAM', 0.72]]);
  });

  it('takes candle volume in coins rather than contracts', () => {
    const sink = decode(
      new OkxAdapter(),
      { type: 'bar', inst: btc!, tf: '1d' },
      {
        arg: { channel: 'candle1Dutc', instId: 'BTC-USDT-SWAP' },
        data: [
          ['1597026383085', '8533.02', '8553.74', '8527.17', '8548.26', '45247', '452.47', '3866000', '0'],
        ],
      },
    );
    expect(sink.bars[0]!.bar.volume).toBe(452.47);
  });

  it('tells book snapshots from updates', () => {
    const data = [
      {
        asks: [['8476.98', '415', '0', '13']],
        bids: [['8476.97', '256', '0', '12']],
        ts: '1597026383085',
        checksum: 1,
      },
    ];
    const arg = { channel: 'books', instId: 'BTC-USDT-SWAP' };
    const sink = decode(
      new OkxAdapter(),
      { type: 'book', inst: btc! },
      { arg, action: 'snapshot', data },
      { arg, action: 'update', data },
    );
    expect(sink.snapshots[0]).toEqual({
      bids: [[8476.97, 2.56]],
      asks: [[8476.98, 4.15]],
      time: 1597026383085,
    });
    expect(sink.deltas).toHaveLength(1);
  });

  it('works out the liquidated side in both position modes', () => {
    const iost = instrument({
      key: 'okx:perp:IOST',
      venue: 'okx',
      base: 'IOST',
      symbol: 'IOST-USDT-SWAP',
      contractSize: 1000,
    });
    const a = new OkxAdapter();
    a.use([iost]);
    const detail = {
      bkLoss: '0',
      bkPx: '0.007831',
      ccy: '',
      posSide: 'short',
      side: 'buy',
      sz: '13',
      ts: '1692266434010',
    };
    const msg = (d: object) => ({
      arg: { channel: 'liquidation-orders', instType: 'SWAP' },
      data: [{ details: [{ ...detail, ...d }], instId: 'IOST-USDT-SWAP', instType: 'SWAP' }],
    });
    const sink = decode(
      a,
      { type: 'liquidations' },
      msg({}),
      msg({ posSide: 'long', side: 'sell' }),
      msg({ posSide: 'net', side: 'sell' }),
      msg({ posSide: 'net', side: 'buy' }),
    );
    expect(sink.liqs.map((l) => l.side)).toEqual(['short', 'long', 'long', 'short']);
    expect(sink.liqs[0]!.notional).toBeCloseTo(0.007831 * 13_000, 9);
  });

  describe('candles', () => {
    const M = 60_000;
    const NOW = 10_000 * M + 30_000;
    /** An exchange that lists this market since the given minute. */
    const okx = (since: number) =>
      mockFetch([
        [
          '/market/',
          (u: URL) => {
            const q = (k: string, otherwise: number) => Number(u.searchParams.get(k) ?? otherwise);
            const all = Array.from({ length: 10_001 - since }, (_, i) => (10_000 - i) * M).filter(
              (t) =>
                t > q('before', 0) &&
                t < q('after', Number.POSITIVE_INFINITY) &&
                (u.pathname.endsWith('/history-candles') || t > NOW - 1_440 * M),
            );
            const data = all.slice(0, Math.min(300, q('limit', 100)));
            return { code: '0', data: data.map((t) => [String(t), '1', '1', '1', '1', '1', '1', '1', '1']) };
          },
        ],
      ]);
    const complete = (bars: Bar[], first: number, last: number) => {
      expect(bars.map((b) => b.time / M)).toEqual(
        Array.from({ length: last - first + 1 }, (_, i) => first + i),
      );
    };
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('come in pages that fit together, from both addresses', async () => {
      const { calls } = okx(0);
      complete(await new OkxAdapter().bars(btc!, '1m', { limit: 1_560 }), 8_441, 10_000);
      expect(calls.map((c) => c.includes('history'))).toEqual([false, false, false, false, true, true]);
      complete(await new OkxAdapter().bars(btc!, '1m', { limit: 1 }), 10_000, 10_000);
      complete(await new OkxAdapter().bars(btc!, '1m', { limit: 280 }), 9_721, 10_000);
      expect(calls).toHaveLength(8);
    });

    it('cover a stretch of the past', async () => {
      const { calls } = okx(0);
      const range = { from: 5_000 * M, to: 5_400 * M };
      complete(await new OkxAdapter().bars(btc!, '1m', range), 5_000, 5_400);
      complete(await new OkxAdapter().bars(btc!, '1m', { to: 5_400 * M, limit: 100 }), 5_301, 5_400);
      expect(calls).toHaveLength(3);
    });

    it('stop where a market began, and stay complete when the clock is slow', async () => {
      const { calls } = okx(9_700);
      vi.setSystemTime(NOW - 8 * M);
      const bars = await new OkxAdapter().bars(btc!, '1m', { limit: 20_000 });
      complete(bars, 9_700, 10_000);
      expect(calls).toHaveLength(6);
    });
  });
});

describe('Hyperliquid', () => {
  const ctx = {
    dayNtlVlm: '9450588.2273',
    funding: '0.0000198',
    markPx: '108.04',
    openInterest: '10764.48',
    oraclePx: '107.99',
    prevDayPx: '111.81',
  };
  const meta: Parameters<typeof parseHyperliquidInstruments>[0] = [
    {
      universe: [
        { name: 'SOL', szDecimals: 2 },
        { name: 'kPEPE', szDecimals: 0 },
        { name: 'OLD', szDecimals: 0, isDelisted: true },
      ],
    },
    [ctx, { ...ctx, markPx: '0.007' }, ctx],
  ];

  it('reads the universe, unscaling k-prefixed coins', () => {
    const list = parseHyperliquidInstruments(meta);
    expect(list.map((i) => [i.base, i.symbol, i.multiplier])).toEqual([
      ['SOL', 'SOL', 1],
      ['PEPE', 'kPEPE', 1000],
    ]);
    expect(hyperliquidTick(108.04, 2)).toBeCloseTo(0.01, 12);
    expect(hyperliquidTick(68_674, 5)).toBe(1);
  });

  it('reads the asset contexts by position', async () => {
    mockFetch([['/info', meta]]);
    const a = new HyperliquidAdapter();
    a.use(parseHyperliquidInstruments(meta));
    const [sol] = await a.derivatives();
    expect(sol).toMatchObject({
      base: 'SOL',
      markPrice: 108.04,
      fundingRate: 0.0000198,
      fundingIntervalHours: 1,
      volume24h: 9450588.2273,
    });
    expect(sol!.openInterest).toBeCloseTo(10764.48 * 108.04, 4);
    expect(sol!.change24h).toBeCloseTo(108.04 / 111.81 - 1, 12);
  });

  it('decodes full books and taker sides', () => {
    const inst = instrument({ key: 'hyperliquid:perp:BTC', venue: 'hyperliquid', symbol: 'BTC' });
    mockFetch([['/info', () => new Response('', { status: 500 })]]);
    const book = decode(
      new HyperliquidAdapter(),
      { type: 'book', inst },
      {
        channel: 'l2Book',
        data: {
          coin: 'BTC',
          time: 1710131872708,
          levels: [[{ px: '68674.0', sz: '0.97139', n: 4 }], [{ px: '68675.0', sz: '0.04396', n: 1 }]],
        },
      },
    );
    expect(book.snapshots).toEqual([
      { bids: [[68674, 0.97139]], asks: [[68675, 0.04396]], time: 1710131872708 },
    ]);
    const trades = decode(
      new HyperliquidAdapter(),
      { type: 'trades', inst },
      {
        channel: 'trades',
        data: [
          { coin: 'BTC', side: 'A', px: '72528.0', sz: '0.11693', time: 1, tid: 5 },
          { coin: 'BTC', side: 'B', px: '72528.0', sz: '1', time: 1, tid: 6 },
        ],
      },
    );
    expect(trades.tradesSeen.map((t) => t.side)).toEqual(['sell', 'buy']);
  });

  it('continues the fast five levels with deeper ones that are asked for now and then', async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const inst = instrument({ key: 'hyperliquid:perp:BTC', venue: 'hyperliquid', symbol: 'BTC' });
    const levels = (from: number, n: number) => [
      Array.from({ length: n }, (_, i) => ({ px: String(from - i), sz: '1', n: 1 })),
      Array.from({ length: n }, (_, i) => ({ px: String(from + 1 + i), sz: '1', n: 1 })),
    ];
    const { fn } = mockFetch([['/info', { coin: 'BTC', time: 1_000_000, levels: levels(100, 20) }]]);
    const a = new HyperliquidAdapter();
    const req = { type: 'book', inst } as const;
    const topic = a.codec.route(req)!.topic;
    expect(JSON.parse(a.codec.frames('subscribe', [topic])[0]!).subscription).toEqual({
      type: 'l2Book',
      coin: 'BTC',
      fast: true,
    });
    const sink = new RecordingSink();
    const top = (time: number, from: number) =>
      a.codec.decode(
        { channel: 'l2Book', data: { coin: 'BTC', time, levels: levels(from, 5), fast: true } },
        sink,
        (t) => (t === topic ? req : undefined),
      );
    top(999_900, 100);
    await vi.advanceTimersByTimeAsync(100);
    expect(sink.snapshots.map((s) => s.bids.length)).toEqual([5, 20]);

    // The price rose by three. Old bids above the new fifth level are gone, and old asks inside the fresh ones too.
    top(1_000_500, 103);
    const { bids, asks } = sink.snapshots.at(-1)!;
    expect(bids.map(([p]) => p)).toEqual(Array.from({ length: 23 }, (_, i) => 103 - i));
    expect(asks.map(([p]) => p)).toEqual(Array.from({ length: 17 }, (_, i) => 104 + i));
    expect(fn).toHaveBeenCalledTimes(1);
    vi.setSystemTime(1_004_000);
    top(1_004_000, 103);
    await vi.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('believes a fast book with fewer than five levels', () => {
    const book = new LayeredBook();
    book.add('deep', {
      bids: [
        [10, 1],
        [9, 1],
      ],
      asks: [
        [11, 1],
        [12, 1],
      ],
      time: 1,
    });
    expect(book.add('top', { bids: [[10, 2]], asks: [[11, 2]], time: 2 })).toEqual({
      bids: [[10, 2]],
      asks: [[11, 2]],
      time: 2,
    });
  });

  it('sums hourly funding into 8 h points', async () => {
    const H = 3_600_000;
    const start = 100 * 8 * H;
    mockFetch([
      [
        '/info',
        Array.from({ length: 16 }, (_, i) => ({
          coin: 'BTC',
          fundingRate: i < 8 ? '0.00001' : '0.00002',
          time: start + (i + 1) * H + 40,
        })),
      ],
    ]);
    const inst = instrument({ venue: 'hyperliquid', symbol: 'BTC' });
    const points = await new HyperliquidAdapter().fundingHistory(inst, 1);
    expect(points.map((p) => p.time)).toEqual([start + 8 * H, start + 16 * H]);
    expect(points[0]!.value).toBeCloseTo(0.00008, 12);
    expect(points[1]!.value).toBeCloseTo(0.00016, 12);
  });
});

describe('Coinbase', () => {
  const [btc] = parseCoinbaseInstruments([
    {
      id: 'BTC-USD',
      base_currency: 'BTC',
      quote_currency: 'USD',
      quote_increment: '0.01',
      status: 'online',
      trading_disabled: false,
    },
    { id: 'BTC-EUR', base_currency: 'BTC', quote_currency: 'EUR', quote_increment: '0.01', status: 'online' },
  ]);

  it('folds timeframes Coinbase does not serve from the largest size that divides them', () => {
    expect(coinbaseSource('4h')[0]).toBe('1h');
    expect(coinbaseSource('30m')[0]).toBe('15m');
    expect(coinbaseSource('12h')[0]).toBe('6h');
    expect(coinbaseSource('1w')[0]).toBe('1d');
  });

  it('flips the maker side to get the aggressor, and applies book changes', () => {
    const a = new CoinbaseAdapter();
    const trades = decode(
      a,
      { type: 'trades', inst: btc! },
      {
        type: 'match',
        trade_id: 10,
        side: 'sell',
        size: '5.23512',
        price: '400.23',
        product_id: 'BTC-USD',
        time: '2014-11-07T08:19:27.028459Z',
      },
    );
    expect(trades.tradesSeen[0]).toMatchObject({
      side: 'buy',
      price: 400.23,
      size: 5.23512,
      time: Date.UTC(2014, 10, 7, 8, 19, 27, 28),
    });
    const book = decode(
      a,
      { type: 'book', inst: btc! },
      {
        type: 'snapshot',
        product_id: 'BTC-USD',
        bids: [['10101.10', '0.45054140']],
        asks: [['10102.55', '0.57753524']],
      },
      {
        type: 'l2update',
        product_id: 'BTC-USD',
        time: '2019-08-14T20:42:27.265Z',
        changes: [
          ['buy', '10101.80', '0.162567'],
          ['sell', '10102.55', '0'],
        ],
      },
    );
    expect(book.snapshots[0]!.bids).toEqual([[10101.1, 0.4505414]]);
    expect(book.deltas[0]).toMatchObject({ bids: [[10101.8, 0.162567]], asks: [[10102.55, 0]] });
  });

  it('does not look for candles from before it opened', async () => {
    const { calls } = mockFetch([['/candles', []]]);
    await new CoinbaseAdapter().bars(btc!, '1w', { limit: 2_200 });
    const starts = calls.map((c) => Date.parse(new URL(c).searchParams.get('start')!));
    expect(Math.min(...starts)).toBe(Date.UTC(2015, 6, 20));
    expect(calls.length).toBeLessThan((365 * 20) / 300);
  });

  it('knows which coin a ticker stands for, and reads all prices at once', async () => {
    const product = (ticker: string) => ({
      id: `${ticker}-USD`,
      base_currency: ticker,
      quote_currency: 'USD',
      quote_increment: '0.01',
      status: 'online',
    });
    mockFetch([
      [
        '/products/stats',
        {
          'EDGE-USD': {
            stats_24hour: { open: '0.05', high: '0.07', low: '0.04', last: '0.06', volume: '100' },
          },
          'TON-USD': { stats_24hour: { open: '1', high: '1', low: '1', last: '0.72', volume: '1' } },
          'TON-EUR': { stats_24hour: { open: '1', high: '1', low: '1', last: '0.6', volume: '1' } },
          // Never traded.
          'META-USD': { stats_24hour: { open: '', high: '', low: '', last: '', volume: '' } },
        },
      ],
      ['/products', ['EDGE', 'TON', 'META'].map(product)],
    ]);
    const a = new CoinbaseAdapter();
    expect((await a.instruments()).map((i) => i.base)).toEqual(['DEFINITIVE', 'GRAM', 'META.COIN']);
    const ticks = await a.tickers('spot');
    expect(ticks.map((t) => [t.base, t.price])).toEqual([
      ['DEFINITIVE', 0.06],
      ['GRAM', 0.72],
    ]);
    expect(ticks[0]).toMatchObject({
      high24h: 0.07,
      low24h: 0.04,
      volume24h: 6,
      change24h: expect.closeTo(0.2),
    });
    expect(await a.tickers('perp')).toEqual([]);
  });

  it('asks again when the answer lacks the current candle, and after an interruption', async () => {
    const open = 1_800_000_000_000;
    vi.useFakeTimers({ now: open + 20_000 });
    let behind = true;
    const rows = (t: number) => [t / 1000, 99, 101, 100, 100.5, 10];
    const { calls } = mockFetch([
      ['/candles', () => (behind ? [rows(open - 60_000)] : [rows(open), rows(open - 60_000)])],
    ]);
    const a = new CoinbaseAdapter();
    const req = { type: 'bar', inst: btc!, tf: '1m' } as const;
    await a.bars(btc!, '1m', { limit: 2 });
    behind = false;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toHaveLength(2);
    // The candle goes on from its real beginning instead of from the first trade that was heard.
    const sink = decode(a, req, {
      type: 'match',
      trade_id: 1,
      side: 'buy',
      size: '2',
      price: '100',
      product_id: 'BTC-USD',
      time: new Date(open + 22_000).toISOString(),
    });
    expect(sink.bars[0]!.bar).toMatchObject({ time: open, open: 100, high: 101, low: 99, volume: 12 });

    a.codec.reset!('matches|BTC-USD|1m', req);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(20_000);
    a.codec.reset!('matches|BTC-USD|1m', req);
    await vi.advanceTimersByTimeAsync(200);
    expect(calls).toHaveLength(3);
  });

  it('builds the forming candle from trades on top of the last one loaded', async () => {
    const now = Date.now();
    const open = Math.floor(now / 60_000) * 60_000;
    mockFetch([['/candles', [[open / 1000, 99, 101, 100, 100.5, 10]]]]);
    const a = new CoinbaseAdapter();
    await a.bars(btc!, '1m', { limit: 1 });
    const match = (price: string, at: number) => ({
      type: 'match',
      trade_id: 1,
      side: 'buy',
      size: '2',
      price,
      product_id: 'BTC-USD',
      time: new Date(at).toISOString(),
    });
    const sink = decode(
      a,
      { type: 'bar', inst: btc!, tf: '1m' },
      match('105', open + 1000),
      match('103', open + 60_500),
    );
    expect(sink.bars.map((b) => b.bar)).toEqual([
      { time: open, open: 100, high: 105, low: 99, close: 105, volume: 12 },
      { time: open + 60_000, open: 103, high: 103, low: 103, close: 103, volume: 2 },
    ]);
  });
});

describe('funding history longer than one page', () => {
  const H = 3_600_000;
  /** Two months of hourly settlements. `answer` picks a page of them in the venue's own order. */
  const pages = (answer: (url: URL, body: unknown, all: number[]) => unknown) => {
    const now = Math.floor(Date.now() / H) * H;
    const all = Array.from({ length: 24 * 60 }, (_, i) => now - i * H).reverse();
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'https://test.invalid');
        if (!/funding.?(rate|history)|info$/i.test(url.pathname) || /fundingInfo/.test(url.pathname))
          return Response.json([]);
        calls++;
        return Response.json(answer(url, init?.body ? JSON.parse(String(init.body)) : null, all) as object);
      }),
    );
    return { calls: () => calls };
  };
  const check = (points: { time: number }[], days: number) => {
    const times = points.map((p) => p.time);
    expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
    expect(times[times.length - 1]! - times[0]!).toBeGreaterThan((days - 0.5) * 24 * H);
  };

  it('Bybit pages backwards', async () => {
    const p = pages((url, _, all) => {
      const from = Number(url.searchParams.get('startTime'));
      const to = Number(url.searchParams.get('endTime'));
      const list = all
        .filter((t) => t >= from && t <= to)
        .slice(-200)
        .reverse();
      return {
        retCode: 0,
        result: { list: list.map((t) => ({ fundingRate: '0.0001', fundingRateTimestamp: String(t) })) },
      };
    });
    check(await new BybitAdapter().fundingHistory(instrument({ venue: 'bybit' }), 30), 30);
    expect(p.calls()).toBe(4);
  });

  it('OKX pages backwards', async () => {
    const p = pages((url, _, all) => {
      const after = Number(url.searchParams.get('after') ?? Number.POSITIVE_INFINITY);
      const list = all
        .filter((t) => t < after)
        .slice(-400)
        .reverse();
      return { code: '0', data: list.map((t) => ({ realizedRate: '0.0001', fundingTime: String(t) })) };
    });
    const points = await new OkxAdapter().fundingHistory(
      instrument({ venue: 'okx', symbol: 'BTC-USDT-SWAP' }),
      30,
    );
    check(points, 30);
    // Hourly settlements are shown as the 8-hour rate they add up to.
    expect(points[5]!.value).toBeCloseTo(0.0008, 12);
    expect(p.calls()).toBe(2);
  });

  it('Binance and Hyperliquid page forwards', async () => {
    const forward = (all: number[], from: number, size: number) =>
      all.filter((t) => t >= from).slice(0, size);
    let p = pages((url, _, all) =>
      forward(all, Number(url.searchParams.get('startTime')), 1000).map((t) => ({
        fundingRate: '0.0001',
        fundingTime: t,
      })),
    );
    check(await new BinanceAdapter().fundingHistory(instrument({ venue: 'binance' }), 50), 50);
    expect(p.calls()).toBe(2);
    p = pages((_, body, all) =>
      forward(all, (body as { startTime: number }).startTime, 500).map((t) => ({
        coin: 'BTC',
        fundingRate: '0.00001',
        time: t,
      })),
    );
    check(
      await new HyperliquidAdapter().fundingHistory(instrument({ venue: 'hyperliquid', symbol: 'BTC' }), 50),
      49.7,
    );
    expect(p.calls()).toBe(3);
  });
});

it('OKX hands out its statistics in pages, newest first', async () => {
  const H = 3_600_000;
  const hour = (i: number) => String(1_000 * H - i * H);
  const page = (q: URLSearchParams) => {
    const end = Number(q.get('end') ?? Number.POSITIVE_INFINITY);
    const all = Array.from({ length: 170 }, (_, i) => [hour(i), i === 0 ? '3' : '1']);
    return { code: '0', data: all.filter((r) => Number(r[0]) < end).slice(0, Number(q.get('limit'))) };
  };
  const { calls } = mockFetch([['www.okx.com', (u: URL) => page(u.searchParams)]]);
  const inst = instrument({ venue: 'okx', symbol: 'BTC-USDT-SWAP' });
  const week = await new OkxAdapter().longShortHistory(inst, '1h', 168);
  expect(week).toHaveLength(168);
  expect(week.every((p, i) => i === 0 || p.time === week[i - 1]!.time + H)).toBe(true);
  expect([week[0]!.long, week.at(-1)!.long]).toEqual([0.5, 0.75]);
  expect(calls).toHaveLength(2);
  // Asked for more than there is, it stops at the end.
  expect(await new OkxAdapter().longShortHistory(inst, '1h', 500)).toHaveLength(170);
});
