// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

const api = {
  technicals: vi.fn(async () => ({ data: { BTC: { rsi4h: 55 } } })),
  assetTechnicals: vi.fn(async ({ base }: { base: string }) => {
    if (base !== 'NVDA') throw new Error(`No exchange has candles for ${base}`);
    return { data: { rsi4h: 71 } };
  }),
};
vi.mock('../src/lib/feed.ts', () => ({
  api,
  feed: { mode: { mode: 'demo' }, onMode: () => () => {}, subscribe: () => () => {} },
}));
const { hasNoReading, mergeFirings, metricText, parseMetric, readMetric, refreshFor } = await import(
  '../src/lib/alerts.ts'
);
const { ticks } = await import('../src/lib/ticks.ts');
type Firing = Parameters<typeof mergeFirings>[0][number];

const firing = (id: string, ruleId: string, time: number, more: Partial<Firing> = {}): Firing => ({
  id,
  ruleId,
  base: 'BTC',
  text: 'BTC price is above 70,000',
  time,
  mode: 'live',
  ...more,
});

describe('alerts that fired', () => {
  it('counts what this device and the server both saw as one event', () => {
    const here = [firing('here', 'rule', 100_000)];
    const server = [firing('server', 'rule', 101_500, { webhook: 'sent' })];
    expect(mergeFirings(here, server)).toEqual([{ ...here[0], webhook: 'sent' }]);
    // The order they arrive in does not matter.
    expect(mergeFirings(server, here)).toEqual(server);
  });

  it('keeps repeated events and those of other alerts apart, newest first', () => {
    const items = [firing('a', 'rule', 100_000)];
    const more = [firing('b', 'rule', 170_000), firing('c', 'other', 100_500), firing('a', 'rule', 100_000)];
    expect(mergeFirings(items, more).map((f) => f.id)).toEqual(['b', 'c', 'a']);
  });

  it('does not grow without end', () => {
    const many = Array.from({ length: 500 }, (_, i) => firing(`f${i}`, `rule${i}`, i));
    const kept = mergeFirings([], many);
    expect(kept.length).toBeLessThan(500);
    expect(kept[0]!.id).toBe('f499');
  });
});

describe('typing a level', () => {
  it('reads numbers the way people write them', () => {
    expect(parseMetric('price', '$45,000')).toBe(45_000);
    expect(parseMetric('price', ' 0.00001234 ')).toBe(0.00001234);
    expect(parseMetric('volume24h', '50M')).toBe(50e6);
    expect(parseMetric('openInterest', '1.5b')).toBe(1.5e9);
    expect(parseMetric('change24h', '5')).toBe(0.05);
    expect(parseMetric('change24h', '−5%')).toBe(-0.05);
    expect(parseMetric('funding8h', '0.05')).toBeCloseTo(0.0005, 12);
    expect(parseMetric('rsi4h', '28.5')).toBe(28.5);
  });

  it('refuses what is not a level', () => {
    for (const text of ['', 'abc', '0', '-5', '1.2.3', '5 000 x', '5%'])
      expect(parseMetric('price', text)).toBeNull();
    expect(parseMetric('change24h', '5M')).toBeNull();
    for (const text of ['0', '100', '-30', '3K']) expect(parseMetric('rsi1d', text)).toBeNull();
  });

  it('fills the field with what it would read back', () => {
    for (const [metric, value] of [
      ['price', 45_123.45],
      ['price', 0.00001234],
      ['volume24h', 1.25e9],
      ['openInterest', 50e6],
      ['change24h', -0.034],
      ['funding8h', 0.000125],
      ['rsi1h', 71.3],
    ] as const)
      expect(parseMetric(metric, metricText(metric, value))).toBeCloseTo(value, 10);
  });
});

describe('assets without a reading', () => {
  it('are told apart from readings that have not arrived yet', () => {
    expect(hasNoReading('SOL', 'price')).toBe(false);
    ticks.apply([
      { base: 'BTC', venue: 'binance', kind: 'perp', price: 1, change24h: 0, volume24h: 0, time: 0 },
    ] as never);
    expect(readMetric('BTC', 'price')).toBe(1);
    expect(hasNoReading('BTC', 'price')).toBe(false);
    expect(hasNoReading('SOL', 'price')).toBe(true);
    // Nothing is known about anyone's RSI yet.
    expect(hasNoReading('SOL', 'rsi4h')).toBe(false);
  });

  it('asks for the RSI of what the common answer leaves out', async () => {
    const all = ['BTC', 'NVDA', 'GONE'];
    await refreshFor([...all, ...all].map((base) => ({ base, metric: 'rsi4h' as const })));
    expect(all.map((b) => readMetric(b, 'rsi4h'))).toEqual([55, 71, null]);
    expect(all.map((b) => hasNoReading(b, 'rsi4h'))).toEqual([false, false, true]);
    expect(api.assetTechnicals.mock.calls.map(([q]) => q.base)).toEqual(['NVDA', 'GONE']);
  });
});
