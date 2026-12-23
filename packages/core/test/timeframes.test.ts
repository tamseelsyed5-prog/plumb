import { describe, expect, it } from 'vitest';
import { barOpen, isTimeframe, nextBarOpen, normalizeBars, resample } from '../src/index.ts';
import { barsFrom } from './helpers.ts';

const at = (s: string) => Date.parse(s);

describe('bar boundaries', () => {
  it('opens weekly bars on Monday and monthly bars on the 1st', () => {
    expect(barOpen(at('2026-12-22T10:00:00Z'), '1w')).toBe(at('2026-12-21T00:00:00Z'));
    expect(barOpen(at('2026-12-21T00:00:00Z'), '1w')).toBe(at('2026-12-21T00:00:00Z'));
    expect(barOpen(at('2026-12-20T23:59:59Z'), '1w')).toBe(at('2026-12-14T00:00:00Z'));
    expect(barOpen(at('2026-02-17T10:00:00Z'), '1M')).toBe(at('2026-02-01T00:00:00Z'));
  });

  it('advances across calendar months of different length', () => {
    expect(nextBarOpen(at('2026-02-10T00:00:00Z'), '1M')).toBe(at('2026-03-01T00:00:00Z'));
    expect(nextBarOpen(at('2026-12-10T00:00:00Z'), '1M')).toBe(at('2027-01-01T00:00:00Z'));
    expect(nextBarOpen(at('2026-12-22T10:01:00Z'), '15m')).toBe(at('2026-12-22T10:15:00Z'));
  });

  it('recognises supported timeframes only', () => {
    expect(isTimeframe('4h')).toBe(true);
    expect(isTimeframe('4H')).toBe(false);
  });
});

describe('resample', () => {
  it('folds OHLCV and taker volume', () => {
    const bars = [
      { time: 0, open: 10, high: 12, low: 9, close: 11, volume: 5, takerBuyVolume: 3 },
      { time: 60_000, open: 11, high: 15, low: 11, close: 14, volume: 2, takerBuyVolume: 1 },
      { time: 300_000, open: 14, high: 14, low: 13, close: 13, volume: 1, takerBuyVolume: 0 },
    ];
    expect(resample(bars, '5m')).toEqual([
      { time: 0, open: 10, high: 15, low: 9, close: 14, volume: 7, takerBuyVolume: 4 },
      { time: 300_000, open: 14, high: 14, low: 13, close: 13, volume: 1, takerBuyVolume: 0 },
    ]);
  });

  it('drops taker volume when any part is unknown instead of reporting a partial sum', () => {
    const [a, b] = barsFrom([1, 2], { step: 60_000 });
    const out = resample([{ ...a!, takerBuyVolume: 1 }, b!], '5m');
    expect(out[0]!.takerBuyVolume).toBeUndefined();
  });

  it('does not modify its input', () => {
    const bars = barsFrom([1, 2, 3], { step: 60_000 });
    const copy = structuredClone(bars);
    resample(bars, '5m');
    expect(bars).toEqual(copy);
  });
});

it('normalizeBars sorts, de-duplicates in favour of the later copy and drops malformed rows', () => {
  const [a, b] = barsFrom([1, 2]);
  const fresher = { ...a!, close: 9 };
  expect(normalizeBars([b!, a!, fresher, { ...a!, time: Number.NaN }]).map((x) => x.close)).toEqual([9, 2]);
});
