import { describe, expect, it } from 'vitest';
import {
  bookStats,
  groupingSteps,
  groupLevels,
  type Level,
  mergeBooks,
  nearBook,
  OrderBook,
  sweepPrice,
} from '../src/index.ts';

describe('OrderBook', () => {
  it('applies deltas, removes emptied levels and keeps both sides sorted', () => {
    const b = new OrderBook('binance');
    b.snapshot(
      [
        [99, 1],
        [98, 2],
      ],
      [
        [101, 1],
        [102, 2],
      ],
      1,
    );
    b.apply(
      [
        [99, 0],
        [98.5, 4],
      ],
      [
        [100.5, 3],
        [102, 5],
      ],
      2,
    );
    expect(b.read(5)).toEqual({
      venue: 'binance',
      time: 2,
      bids: [
        [98.5, 4],
        [98, 2],
      ],
      asks: [
        [100.5, 3],
        [101, 1],
        [102, 5],
      ],
    });
    expect(b.crossed).toBe(false);
  });

  it('reports a crossed book', () => {
    const b = new OrderBook('binance');
    b.snapshot([[100, 1]], [[101, 1]], 1);
    b.apply([[101.5, 1]], [], 2);
    expect(b.crossed).toBe(true);
  });

  it('bounds memory by dropping the levels furthest from the touch', () => {
    const b = new OrderBook('okx', 3);
    b.snapshot(
      [
        [1, 1],
        [2, 1],
        [3, 1],
        [4, 1],
      ],
      [
        [5, 1],
        [6, 1],
        [7, 1],
        [8, 1],
      ],
      1,
    );
    expect(b.read(10).bids.map((l) => l[0])).toEqual([4, 3, 2]);
    expect(b.read(10).asks.map((l) => l[0])).toEqual([5, 6, 7]);
  });

  it('survives a long random sequence and matches a naive model', () => {
    const b = new OrderBook('bybit');
    const model = new Map<number, number>();
    b.snapshot([], [], 0);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 5000; i++) {
      const p = Math.floor(rnd() * 200) / 2;
      const s = rnd() < 0.4 ? 0 : rnd();
      b.apply([[p, s]], [], i);
      if (s) model.set(p, s);
      else model.delete(p);
    }
    expect(b.read(1000).bids).toEqual([...model].sort((x, y) => y[0] - x[0]));
  });
});

describe('grouping', () => {
  it('never shows liquidity at a better price than exists', () => {
    expect(
      groupLevels(
        [
          [99.9, 1],
          [99.4, 2],
          [98.7, 1],
        ],
        1,
        'bid',
      ),
    ).toEqual([
      [99, 3],
      [98, 1],
    ]);
    expect(
      groupLevels(
        [
          [100.1, 1],
          [100.6, 2],
          [101.2, 1],
        ],
        1,
        'ask',
      ),
    ).toEqual([
      [101, 3],
      [102, 1],
    ]);
  });

  it('is immune to binary floating point at bucket edges', () => {
    expect(groupLevels([[0.3, 1]], 0.1, 'bid')).toEqual([[0.3, 1]]);
    expect(groupLevels([[0.7, 1]], 0.1, 'ask')).toEqual([[0.7, 1]]);
  });

  it('adds up venues at the same bucket', () => {
    const m = mergeBooks(
      [
        { venue: 'binance', time: 1, bids: [[100, 1]], asks: [[101, 1]] },
        {
          venue: 'okx',
          time: 5,
          bids: [
            [100, 2],
            [99, 1],
          ],
          asks: [[102, 1]],
        },
      ],
      1,
      10,
    );
    expect(m).toMatchObject({
      venue: 'all',
      time: 5,
      best: [100, 101],
      bids: [
        [100, 3],
        [99, 1],
      ],
      asks: [
        [101, 1],
        [102, 1],
      ],
    });
  });

  it('offers round steps from the tick upward', () => {
    expect(groupingSteps(0.1, 45_000)).toEqual([0.1, 0.5, 1, 5, 10, 50]);
    expect(groupingSteps(0.01, 100)).toEqual([0.01, 0.05, 0.1]);
    expect(groupingSteps(0.25, 1000)[0]).toBe(0.25);
  });
});

describe('nearBook', () => {
  const book = (bids: Level[], asks: Level[]) => ({ venue: 'binance' as const, time: 0, bids, asks });

  it('counts what rests within one percent', () => {
    const b = book(
      [
        [99.5, 2],
        [99, 3],
        [50, 100],
      ],
      [
        [100.5, 1],
        [101, 1],
        [150, 9],
      ],
    );
    expect(nearBook(b)).toEqual({ within: 0.01, bids: 496, asks: 201.5 });
    const s = bookStats(b)!;
    expect([s.mid, s.spread, s.spreadBps]).toEqual([100, 1, 100]);
    expect(s.bidShare).toBeCloseTo(496 / 697.5, 12);
    expect(bookStats(book([], [[1, 1]]))).toBeNull();
  });

  it('measures both sides as far as the shorter one goes', () => {
    const n = nearBook(
      book(
        [
          [99.9, 1],
          [99.8, 1],
          [99.2, 50],
        ],
        [
          [100.1, 1],
          [100.2, 1],
        ],
      ),
    )!;
    expect(n.within).toBeCloseTo(0.002, 10);
    expect(n.bids).toBeCloseTo(199.7, 8);
    expect(n.asks).toBeCloseTo(200.3, 8);
  });

  it('is measured before a book is cut to the rows on screen, and adds up across exchanges', () => {
    const deep = book(
      Array.from({ length: 100 }, (_, i): Level => [99.99 - i * 0.01, 1]),
      Array.from({ length: 100 }, (_, i): Level => [100.01 + i * 0.01, 1]),
    );
    const shallow = book([[99.99, 1]], [[100.01, 1]]);
    const merged = mergeBooks([deep, shallow], 0.01, 5);
    expect(merged.bids).toHaveLength(5);
    expect(merged.near!.within).toBeCloseTo(0.01, 10);
    expect(merged.near!.bids).toBeCloseTo(nearBook(deep)!.bids + 99.99, 8);
  });
});

it('reports the true spread of a grouped book', () => {
  const raw = {
    venue: 'binance' as const,
    time: 1,
    bids: [[58.29, 1] as const, [58.21, 1] as const],
    asks: [[58.31, 1] as const],
  };
  const grouped = mergeBooks([raw], 0.05, 10);
  expect([grouped.bids[0]![0], grouped.asks[0]![0]]).toEqual([58.25, 58.35]);
  expect(bookStats(grouped)!.spread).toBeCloseTo(0.02);
  expect(mergeBooks([{ ...raw, asks: [] }], 0.05, 10).best).toBeUndefined();
});

it('sweepPrice averages across levels and refuses a book that is too thin', () => {
  expect(
    sweepPrice(
      [
        [100, 1],
        [102, 1],
      ],
      2,
    ),
  ).toBe(101);
  expect(sweepPrice([[100, 1]], 2)).toBeNull();
  expect(sweepPrice([[100, 1]], 0)).toBeNull();
});
