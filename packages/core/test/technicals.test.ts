import { describe, expect, it } from 'vitest';
import {
  type Bar,
  computeChanges,
  computeTechnicals,
  DAY,
  HOUR,
  MINUTE,
  shapeOf,
  sparklineOf,
} from '../src/index.ts';

/** `n` candles that end at `end`, closing at 100, 101 and so on. */
const bars = (n: number, ms: number, end = (n - 1) * ms) =>
  Array.from({ length: n }, (_, i): Bar => {
    return { time: end - (n - 1 - i) * ms, open: 1, high: 1, low: 1, close: 100 + i, volume: 1 };
  });

describe('technical readings', () => {
  it('are blank without enough history', () => {
    expect(computeTechnicals(bars(5, HOUR), bars(5, DAY))).toEqual({
      rsi1h: null,
      rsi4h: null,
      rsi1d: null,
      volatility30d: null,
      change90d: null,
    });
  });

  it('come from hourly and daily candles', () => {
    const t = computeTechnicals(bars(600, HOUR), bars(120, DAY));
    expect(t.rsi1h).toBe(100);
    expect(t.change90d).toBeCloseTo(219 / 129 - 1, 12);
  });
});

describe('changes from candles', () => {
  it('compare the last close with the one that long ago', () => {
    const c = computeChanges(bars(61, MINUTE), bars(600, HOUR), bars(366, DAY));
    expect(c.change1h).toBeCloseTo(160 / 100 - 1, 12);
    expect(c.change7d).toBeCloseTo(699 / (699 - 168) - 1, 12);
    expect(c.change30d).toBeCloseTo(465 / 435 - 1, 12);
    expect(c.change1y).toBeCloseTo(465 / 100 - 1, 12);
  });

  it('go by the clock where candles are missing', () => {
    // A stock without trades at night: the close from before the pause is the one that counts.
    const week = bars(169, HOUR);
    const gaps = week.filter((_b, i) => i === 168 || i < 2 || i > 40);
    expect(computeChanges([], gaps, []).change7d).toBeCloseTo(268 / 100 - 1, 12);
    expect(computeChanges(bars(61, MINUTE).slice(1), [], []).change1h).toBeNull();
  });

  it('are blank for an asset that is younger than that', () => {
    expect(computeChanges([], [], [])).toEqual({
      change1h: null,
      change7d: null,
      change30d: null,
      change1y: null,
      sparkline: [],
    });
    expect(computeChanges([], bars(100, HOUR), bars(5, DAY))).toMatchObject({
      change7d: null,
      change30d: null,
    });
  });
});

it('a week of hourly prices becomes a shape of 56 points that ends with the last', () => {
  const week = Array.from({ length: 168 }, (_, i) => 47_123.456789 + i);
  const line = sparklineOf(week.map((v, i) => (i === 167 ? 60_000 : v)));
  expect(line).toHaveLength(56);
  expect([line[0], line.at(-2), line.at(-1)]).toEqual([0, 1, 99]);
  // A dollar stays flat, whatever its last digit does. Something that costs nothing has no shape.
  expect(shapeOf([1, 1.0004, 0.9996, 1])).toEqual([50, 53, 46, 50]);
  expect(shapeOf([0, 0])).toEqual([50, 50]);
  expect(shapeOf([])).toEqual([]);
  expect(computeChanges([], bars(600, HOUR), []).sparkline).toHaveLength(56);
});
