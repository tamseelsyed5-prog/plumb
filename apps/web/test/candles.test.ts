// @vitest-environment jsdom
import { type Bar, HOUR, type Instrument } from '@plumb/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** An exchange with 5,000 hours of candles, the last one ending now. */
const NOW = Math.floor(Date.now() / HOUR);
const FIRST = NOW - 4_999;
interface Question {
  range: { from?: number; to?: number; limit?: number };
}
const bars = vi.fn(async ({ range }: Question): Promise<Bar[]> => {
  const last = Math.min(NOW, Math.floor((range.to ?? Number.POSITIVE_INFINITY) / HOUR));
  const first = Math.max(FIRST, last - range.limit! + 1);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => {
    const time = (first + i) * HOUR;
    return { time, open: 1, high: 1, low: 1, close: 1, volume: 1 };
  });
});
const instruments = vi.fn(async (_: { venue: string }): Promise<Instrument[]> => []);
vi.mock('../src/lib/feed.ts', () => ({
  api: { bars, instruments },
  feed: { mode: { mode: 'live' }, onMode: () => () => {}, subscribe: () => () => {} },
}));
const { PAGE_BARS, VenueProvider } = await import('../src/features/chart/engine/provider.ts');
const { setMarkets } = await import('../src/features/chart/engine/markets.ts');

const market = { key: 'okx:perp:BTC', venue: 'okx', kind: 'perp', base: 'BTC', quote: 'USDT' } as Instrument;
const provider = new VenueProvider('okx', false);
const load = (limit: number, signal?: AbortSignal) => {
  const shown: number[] = [];
  const all = provider.getBarsProgressive(
    'BTCUSDT.P',
    '60',
    { limit },
    (b) => {
      shown.push(b.length);
    },
    { signal },
  );
  return all.then((b) => ({ hours: b.map((x) => x.time / HOUR), shown }));
};

beforeEach(() => {
  setMarkets([market]);
  bars.mockClear();
});

describe('the candles of a chart', () => {
  it('show the newest while the others are on their way, without a gap or a repeat', async () => {
    const { hours, shown } = await load(PAGE_BARS);
    expect(shown).toEqual([280]);
    expect(hours).toEqual(Array.from({ length: PAGE_BARS }, (_, i) => NOW - PAGE_BARS + 1 + i));
  });

  it('are not all asked for when someone has moved on', async () => {
    const { hours, shown } = await load(PAGE_BARS, AbortSignal.abort());
    expect([hours.length, shown, bars.mock.calls.length]).toEqual([280, [], 1]);
  });

  it('stay on screen when the older ones cannot be had', async () => {
    const answer = bars.getMockImplementation()!;
    bars.mockImplementationOnce(answer).mockRejectedValueOnce(new Error('away'));
    expect((await load(PAGE_BARS)).hours).toHaveLength(280);
  });

  it('wait for an exchange that is slow to say what it lists', async () => {
    setMarkets([]);
    let answer = (_: Instrument[]) => {};
    instruments.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const loading = load(PAGE_BARS);
    await vi.waitFor(() => expect(instruments).toHaveBeenCalledWith({ venue: 'okx' }));
    expect(bars).not.toHaveBeenCalled();
    answer([market]);
    expect((await loading).hours).toHaveLength(PAGE_BARS);
  });

  it('come a page at a time, however many the chart may hold', async () => {
    expect(await provider.getBars('BTCUSDT.P', '60', { limit: 20_000 })).toHaveLength(PAGE_BARS + 1);
    // Three months of hours fit into it.
    expect(PAGE_BARS).toBeGreaterThan(90 * 24);
    // What was missed while the connection was down is wanted in full.
    await provider.getBars('BTCUSDT.P', '60', { from: 0, limit: 20_000 });
    expect(bars.mock.lastCall![0].range).toEqual({ from: 0, limit: 20_000 });
  });
});
