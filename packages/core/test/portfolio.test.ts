import { describe, expect, it } from 'vitest';
import type { Transaction } from '../src/index.ts';
import { performance, quantityHeld, summarize } from '../src/index.ts';

let n = 0;
const tx = (
  type: Transaction['type'],
  quantity: number,
  price: number,
  day: number,
  extra: Partial<Transaction> = {},
): Transaction => ({
  id: `t${n++}`,
  base: 'BTC',
  type,
  quantity,
  price,
  fee: 0,
  time: day * 86_400_000,
  ...extra,
});
const at =
  (price: number, change24h = 0) =>
  () => ({ price, change24h });

describe('summarize', () => {
  it('averages cost across buys and realizes profit on sale', () => {
    const s = summarize([tx('buy', 1, 100, 1), tx('buy', 1, 200, 2), tx('sell', 1, 250, 3)], at(300));
    const h = s.holdings[0]!;
    expect(h.averageCost).toBe(150);
    expect(h.realized).toBe(100);
    expect(h.unrealized).toBe(150);
    expect(h.unrealizedPct).toBe(1);
    expect(s.value).toBe(300);
  });

  it('adds fees to cost on the way in and takes them from proceeds on the way out', () => {
    const s = summarize([tx('buy', 1, 100, 1, { fee: 10 }), tx('sell', 1, 150, 2, { fee: 5 })], at(1));
    expect(s.realized).toBe(35);
    expect(s.holdings).toEqual([]);
  });

  it('replays in time order whatever order entries were typed in', () => {
    const a = [tx('buy', 2, 100, 1), tx('sell', 1, 200, 2), tx('buy', 1, 300, 3)];
    expect(summarize([a[2]!, a[1]!, a[0]!], at(300))).toEqual(summarize(a, at(300)));
  });

  it('never goes short when more is sold than held', () => {
    const s = summarize([tx('buy', 1, 100, 1), tx('sell', 5, 200, 2)], at(200));
    expect(s.holdings).toEqual([]);
    expect(s.realized).toBe(100);
  });

  it('a transfer out reduces cost without realising anything', () => {
    const s = summarize([tx('buy', 2, 100, 1), tx('transfer-out', 1, 500, 2)], at(100));
    expect(s.realized).toBe(0);
    expect(s.holdings[0]).toMatchObject({ quantity: 1, costBasis: 100 });
  });

  it('lists assets without a price rather than valuing them at zero', () => {
    const s = summarize([tx('buy', 1, 100, 1), tx('buy', 1, 5, 1, { base: 'XYZ' })], (b) =>
      b === 'BTC' ? { price: 100, change24h: 0 } : null,
    );
    expect(s.unpriced).toEqual(['XYZ']);
    expect(s.value).toBe(100);
    expect(s.unrealized).toBe(0);
    expect(s.holdings.at(-1)).toMatchObject({ base: 'XYZ', value: null, weight: 0 });
  });

  it('derives the day change from price moves', () => {
    const s = summarize([tx('buy', 1, 100, 1)], at(110, 0.1));
    expect(s.change24h).toBeCloseTo(10, 10);
    expect(s.change24hPct).toBeCloseTo(0.1, 10);
  });
});

it('quantityHeld respects the point in time', () => {
  const t = [tx('buy', 2, 1, 1), tx('sell', 1, 1, 5)];
  expect(quantityHeld(t, 'BTC', 3 * 86_400_000)).toBe(2);
  expect(quantityHeld(t, 'BTC')).toBe(1);
  expect(quantityHeld(t, 'ETH')).toBe(0);
});

it('performance values each day at its close and carries the last close over gaps', () => {
  const day = 86_400_000;
  const bar = (d: number, close: number) => ({
    time: d * day,
    open: close,
    high: close,
    low: close,
    close,
    volume: 0,
  });
  const p = performance(
    [tx('buy', 1, 100, 1), tx('sell', 1, 130, 4)],
    new Map([['BTC', [bar(1, 110), bar(2, 120), bar(4, 130)]]]),
    day,
    4 * day,
  );
  expect(p.map((x) => x.value)).toEqual([110, 120, 120, 0]);
  expect(p.map((x) => x.invested)).toEqual([100, 100, 100, -30]);
});

it('performance values an asset at what was paid until its price history begins', () => {
  const day = 86_400_000;
  const close = (d: number, c: number) => ({ time: d * day, open: c, high: c, low: c, close: c, volume: 0 });
  const p = performance(
    [tx('buy', 2, 100, 1), tx('buy', 1, 5, 1, { base: 'XYZ' })],
    new Map([['BTC', [close(3, 150)]]]),
    day,
    3 * day,
  );
  expect(p.map((x) => x.value)).toEqual([205, 205, 305]);
});
