import { describe, expect, it } from 'vitest';
import type { AssetDerivatives, Liquidation } from '../src/index.ts';
import { DEFAULT_THRESHOLDS, EventDetector } from '../src/index.ts';

const MIN = 60_000;
const tick = (price: number, time: number) => ({
  base: 'BTC',
  venue: 'binance' as const,
  kind: 'spot' as const,
  price,
  time,
  change24h: 0,
  high24h: 0,
  low24h: 0,
  volume24h: 1e9,
});
const der = (d: Partial<AssetDerivatives>): AssetDerivatives => ({
  base: 'BTC',
  quotes: [],
  openInterest: 1e9,
  volume24h: 1e9,
  funding8h: 0.0001,
  markPrice: 1,
  change24h: 0,
  oiToVolume: 1,
  ...d,
});
const liq = (l: Partial<Liquidation>): Liquidation => ({
  id: 'l',
  time: 0,
  venue: 'okx',
  base: 'BTC',
  side: 'long',
  price: 45_000,
  notional: 1e6,
  ...l,
});

describe('EventDetector', () => {
  it('reports a sharp move once, then stays quiet', () => {
    const d = new EventDetector();
    expect(d.onTicks([tick(100, 0)])).toEqual([]);
    expect(d.onTicks([tick(101, 5 * MIN)])).toEqual([]);
    const [e] = d.onTicks([tick(97, 10 * MIN)]);
    expect(e).toMatchObject({ kind: 'price-move', tone: 'down', title: 'BTC down 3.00% in 10 min' });
    expect(d.onTicks([tick(95, 11 * MIN)])).toEqual([]);
  });

  it('forgets prices older than the window', () => {
    const d = new EventDetector();
    d.onTicks([tick(100, 0)]);
    for (let m = 1; m <= 20; m++) expect(d.onTicks([tick(100 + m * 0.1, m * MIN)])).toEqual([]);
    expect(d.onTicks([tick(102.3, 21 * MIN)])).toEqual([]);
  });

  it('leaves out what hardly anyone trades', () => {
    const d = new EventDetector();
    const quiet = { volume24h: DEFAULT_THRESHOLDS.volumeFloor - 1 };
    d.onTicks([{ ...tick(100, 0), ...quiet }]);
    expect(d.onTicks([{ ...tick(150, MIN), ...quiet }])).toEqual([]);
    const small = { openInterest: DEFAULT_THRESHOLDS.openInterestFloor - 1 };
    expect(d.onDerivatives([der({ funding8h: 0.01, ...small })], 0)).toEqual([]);
    expect(
      d.onDerivatives([der({ funding8h: 0.01, openInterest: DEFAULT_THRESHOLDS.openInterestFloor })], 1),
    ).toHaveLength(1);
  });

  it('reports a funding flip but not noise around zero', () => {
    const d = new EventDetector();
    d.onDerivatives([der({ funding8h: 0.00005 })], 0);
    expect(d.onDerivatives([der({ funding8h: -0.000001 })], 1)).toEqual([]);
    d.onDerivatives([der({ funding8h: 0.00005 })], 2);
    expect(d.onDerivatives([der({ funding8h: -0.00005 })], 3)[0]).toMatchObject({
      kind: 'funding-flip',
      tone: 'down',
      title: 'BTC funding turned negative',
    });
  });

  it('reports open-interest jumps', () => {
    const d = new EventDetector();
    d.onDerivatives([der({})], 0);
    expect(d.onDerivatives([der({ openInterest: 1.06e9 })], 10 * MIN)[0]).toMatchObject({
      kind: 'oi-surge',
      title: 'BTC open interest up 6.00% within the hour',
    });
  });

  it('compares open interest with the past hour only', () => {
    const d = new EventDetector();
    d.onDerivatives([der({})], 0);
    // Slowly up by 6%, but never by more than 3% within an hour.
    for (let m = 1; m <= 120; m++)
      expect(d.onDerivatives([der({ openInterest: 1e9 * (1 + 0.0005 * m) })], m * MIN)).toEqual([]);
  });

  it('keeps a bounded history, however often the figures arrive', () => {
    const d = new EventDetector();
    // Three hours, two updates a second.
    for (let t = 0; t < 180 * MIN; t += 500) {
      d.onTicks([tick(100, t)]);
      d.onDerivatives([der({})], t);
    }
    expect(d.kept).toBeLessThanOrEqual(61 + 91);
  });

  it('scales the liquidation threshold with the market', () => {
    const d = new EventDetector();
    expect(d.onLiquidations([liq({ notional: 300_000 })])[0]).toMatchObject({
      tone: 'down',
      title: '$300K BTC long liquidated',
      detail: 'OKX at $45,000.00',
    });
    d.onDerivatives([der({ volume24h: 1e10 })], 0);
    expect(d.onLiquidations([liq({ notional: 300_000 })])).toEqual([]);
    expect(d.onLiquidations([liq({ notional: 5e6, side: 'short' })])[0]!.tone).toBe('up');
  });
});
