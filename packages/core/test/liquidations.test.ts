import { describe, expect, it } from 'vitest';
import { liquidationField, liquidationMap, liquidationPrice, liquidationTotals } from '../src/index.ts';
import { barsFrom } from './helpers.ts';

it('liquidationPrice sits one initial margin away, less maintenance', () => {
  expect(liquidationPrice(100, 10, 'long', 0.005)).toBeCloseTo(90.5, 10);
  expect(liquidationPrice(100, 10, 'short', 0.005)).toBeCloseTo(109.5, 10);
  // Leverage beyond what maintenance allows liquidates at entry instead of on the wrong side of it.
  expect(liquidationPrice(100, 400, 'long', 0.005)).toBe(100);
});

describe('liquidation model', () => {
  const flat = barsFrom(
    Array.from({ length: 30 }, () => 100),
    { wick: 0.001, volume: 1000 },
  );

  it('places longs below and shorts above, in equal measure for balanced flow', () => {
    const balanced = flat.map((b) => ({ ...b, takerBuyVolume: 500 }));
    const m = liquidationMap(balanced, null, { padding: 0.3, rows: 400 })!;
    const total = (side: string) => m.rows.filter((r) => r.side === side).reduce((s, r) => s + r.total, 0);
    expect(m.rows.every((r) => (r.side === 'long' ? r.price < 100 : r.price > 100))).toBe(true);
    expect(total('long') / total('short')).toBeCloseTo(1, 1);
  });

  it('clears levels that price trades through', () => {
    const before = liquidationMap(flat, null, { padding: 0.3, rows: 400 })!;
    const crash = [...flat, { time: 30 * 3_600_000, open: 100, high: 100, low: 85, close: 86, volume: 0 }];
    const after = liquidationMap(crash, null, { padding: 0.3, rows: 400 })!;
    const inRange = (rows: typeof after.rows) =>
      rows.filter((r) => r.price > 85.5 && r.price < 99.5).reduce((s, r) => s + r.total, 0);
    expect(inRange(before.rows)).toBeGreaterThan(0);
    expect(inRange(after.rows)).toBe(0);
  });

  it('tilts the aggressive side toward higher leverage', () => {
    const buys = flat.map((b) => ({ ...b, takerBuyVolume: 900 }));
    const m = liquidationMap(buys, null, { padding: 0.3, rows: 400 })!;
    const nearShare = (side: string) => {
      const rows = m.rows.filter((r) => r.side === side);
      const all = rows.reduce((s, r) => s + r.total, 0);
      return rows.reduce((s, r) => s + r.byTier.slice(2).reduce((a, b) => a + b, 0), 0) / all;
    };
    expect(nearShare('long')).toBeGreaterThan(nearShare('short'));
  });

  it('returns a column per bar and tracks the maximum', () => {
    const f = liquidationField(flat, null, { rows: 50 })!;
    expect(f.values.length).toBe(30 * 50);
    expect(f.max).toBe(Math.max(...f.values));
    expect(liquidationField(flat.slice(0, 1))).toBeNull();
  });

  it('puts rows on whole multiples of a requested step', () => {
    const f = liquidationField(flat, null, { step: 0.25, padding: 0.1 })!;
    expect(f.rowStep).toBe(0.25);
    expect(f.priceMin / 0.25).toBeCloseTo(Math.round(f.priceMin / 0.25), 9);
    expect(f.values.length).toBe(30 * f.rows);
    expect(f.priceMin).toBeLessThanOrEqual(90.1);
    expect(f.priceMin + f.rows * f.rowStep).toBeGreaterThanOrEqual(109.9);
  });

  it('widens a step that is far too fine for the range', () => {
    expect(liquidationField(flat, null, { step: 0.0001 })!.rows).toBeLessThanOrEqual(801);
  });
});

describe('liquidation totals', () => {
  const buckets = [
    { time: 0, long: 10, short: 0 },
    { time: 100, long: 30, short: 10 },
  ];
  it('adds both sides from a point in time', () => {
    expect(liquidationTotals(buckets)).toEqual({ long: 40, short: 10, total: 50, longShare: 0.8 });
    expect(liquidationTotals(buckets, 50)).toEqual({ long: 30, short: 10, total: 40, longShare: 0.75 });
    expect(liquidationTotals([]).longShare).toBeNaN();
  });
});
