import { type Bar, barOpen, DAY, HOUR, type Timeframe } from '@plumb/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BinanceAdapter } from '../src/venues/binance.ts';
import { BybitAdapter } from '../src/venues/bybit.ts';
import { HyperliquidAdapter } from '../src/venues/hyperliquid.ts';
import type { ChannelRequest, VenueAdapter } from '../src/venues/types.ts';
import { instrument, mockFetch, RecordingSink } from './helpers.ts';

/** A Wednesday, so that no week, month or block of three days begins today. */
const NOW = Date.UTC(2026, 11, 23, 10, 20);
const TODAY = Date.UTC(2026, 11, 23);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The price is the number of the day, so a candle shows which days it is made of. */
const dayNumber = (t: number) => Math.floor(t / DAY);
const candle = (t: number, close = dayNumber(t) + 0.5) => ({
  t,
  o: String(dayNumber(t)),
  h: String(dayNumber(t) + 1),
  l: String(dayNumber(t) - 1),
  c: String(close),
  v: '10',
});

/** Answers as Hyperliquid does: every candle of that size between two moments. */
function hyperliquid() {
  const asked: { interval: string; startTime: number; endTime: number }[] = [];
  const size: Record<string, number> = { '1d': DAY, '2h': 2 * HOUR };
  mockFetch([
    [
      '/info',
      (_: URL, init?: RequestInit) => {
        const { req } = JSON.parse(String(init!.body));
        asked.push(req);
        const step = size[req.interval]!;
        const first = Math.ceil(req.startTime / step) * step;
        const count = Math.max(0, Math.floor((Math.min(req.endTime, NOW) - first) / step) + 1);
        return Array.from({ length: count }, (_, i) => candle(first + i * step));
      },
    ],
  ]);
  return asked;
}
const btc = instrument({ key: 'hyperliquid:perp:BTC', venue: 'hyperliquid', symbol: 'BTC' });

/** Decodes with several requests subscribed at once, as `VenueStream` does. */
function listen(a: VenueAdapter, reqs: ChannelRequest[]) {
  const sink = new RecordingSink();
  const topics = new Map(reqs.map((r) => [a.codec.route(r)!.topic, r]));
  return { sink, topics, hear: (m: unknown) => a.codec.decode(m, sink, (t) => topics.get(t)) };
}

describe('candles built from finer ones', () => {
  it.each<[Timeframe, string]>([
    ['1w', '1d'],
    ['1M', '1d'],
    ['6h', '2h'],
  ])('Hyperliquid %s come from %s and begin when everyone else’s do', async (tf, source) => {
    const asked = hyperliquid();
    const bars = await new HyperliquidAdapter().bars(btc, tf, { limit: 4 });
    expect(asked.map((r) => r.interval)).toEqual([source]);
    expect(bars).toHaveLength(4);
    for (const b of bars) expect(b.time).toBe(barOpen(b.time, tf));
    expect(bars.at(-1)!.time).toBe(barOpen(NOW, tf));
    // The first one is complete too: it opens at its first day's price.
    expect(bars[0]!.open).toBe(dayNumber(bars[0]!.time));
    expect(bars[0]!.close).toBe(dayNumber(bars[1]!.time - 1) + 0.5);
  });

  it('asks for whole candles when a stretch of the past begins and ends inside one', async () => {
    const asked = hyperliquid();
    const monday = Date.UTC(2026, 9, 5);
    const bars = await new HyperliquidAdapter().bars(btc, '1w', {
      from: monday + 3 * DAY,
      to: monday + 9 * DAY,
    });
    expect(bars.map((b) => [b.time, b.volume])).toEqual([
      [monday, 70],
      [monday + 7 * DAY, 70],
    ]);
    expect(asked[0]).toMatchObject({ startTime: monday, endTime: monday + 14 * DAY - 1 });
  });

  it('keeps the last candle up to date from the stream it is made of', async () => {
    hyperliquid();
    const a = new HyperliquidAdapter();
    const { sink, topics, hear } = listen(a, [
      { type: 'bar', inst: btc, tf: '1d' },
      { type: 'bar', inst: btc, tf: '1w' },
    ]);
    // Both rest on one subscription.
    expect(new Set([...topics.keys()].map(a.codec.wireKey!))).toEqual(new Set(['candle:BTC:1d']));
    const update = (t: number, close: number, v: string) =>
      hear({ channel: 'candle', data: { ...candle(t, close), v, s: 'BTC', i: '1d' } });

    update(TODAY, 5, '11');
    // Nothing is known about the week yet, so only the day can be shown.
    expect(sink.bars.map((b) => b.tf)).toEqual(['1d']);

    const [week] = await a.bars(btc, '1w', { limit: 1 });
    expect(week).toMatchObject({ time: Date.UTC(2026, 11, 21), volume: 30 });
    update(TODAY, 99_999, '14');
    const shown = sink.bars.at(-1)!;
    expect(shown.tf).toBe('1w');
    expect(shown.bar).toMatchObject({ time: week!.time, open: week!.open, close: 99_999, volume: 34 });

    // Midnight on a Sunday: the next week starts with its first day.
    update(Date.UTC(2026, 11, 28), 7, '1');
    expect(sink.bars.at(-1)!.bar).toMatchObject({ time: Date.UTC(2026, 11, 28), close: 7, volume: 1 });
  });

  it('reads the last candle again after an interruption, but not right after it was loaded', async () => {
    const asked = hyperliquid();
    const a = new HyperliquidAdapter();
    const req = { type: 'bar', inst: btc, tf: '1w' } as const;
    await a.bars(btc, '1w', { limit: 2 });
    a.codec.reset!('candle:BTC:1d>1w', req);
    expect(asked).toHaveLength(1);
    vi.setSystemTime(NOW + 60_000);
    a.codec.reset!('candle:BTC:1d>1w', req);
    await vi.advanceTimersByTimeAsync(100);
    expect(asked).toHaveLength(2);
  });

  it('counts three days from the same day for every coin on Binance and Bybit', async () => {
    const days = (n: number) => Array.from({ length: n }, (_, i) => TODAY - (n - 1 - i) * DAY);
    const { calls } = mockFetch([
      [
        '/api/v3/klines',
        (u: URL) =>
          days(Number(u.searchParams.get('limit'))).map((t) => [t, '1', '2', '1', '2', '3', 0, 0, 0, '1']),
      ],
      [
        'bybit.com/v5/market/kline',
        (u: URL) => ({
          retCode: 0,
          result: {
            list: days(Number(u.searchParams.get('limit')))
              .reverse()
              .map((t) => [String(t), '1', '2', '1', '2', '3', '6']),
          },
        }),
      ],
    ]);
    for (const [a, inst] of [
      [new BinanceAdapter(), instrument({ key: 'binance:spot:BTC', kind: 'spot' })],
      [new BybitAdapter(), instrument({ key: 'bybit:perp:BTC', venue: 'bybit' })],
    ] as const) {
      const bars: Bar[] = await a.bars(inst, '3d', { limit: 10 });
      expect(bars).toHaveLength(10);
      expect(bars.map((b) => b.time)).toEqual(bars.map((b) => barOpen(b.time, '3d')));
      const { topics } = listen(a, [{ type: 'bar', inst, tf: '3d' }]);
      expect(a.codec.frames('subscribe', [...topics.keys()].map(a.codec.wireKey!))[0]).toMatch(
        /btcusdt@kline_1d"|kline\.D\.BTCUSDT"/,
      );
    }
    expect(calls.every((u) => /interval=(1d|D)\b/.test(u))).toBe(true);
  });
});
