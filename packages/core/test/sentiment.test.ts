import { describe, expect, it } from 'vitest';
import type { AssetProfile } from '../src/index.ts';
import {
  aftermath,
  altSeason,
  breadth,
  distribution,
  fearGreedLabel,
  isAltcoin,
  leverageHeat,
  splitScaledBase,
  upcomingEvents,
} from '../src/index.ts';

const asset = (base: string, marketCap: number, change90d: number | null): AssetProfile => ({
  base,
  name: base,
  assetClass: 'crypto',
  rank: 0,
  sectors: [],
  price: 1,
  marketCap,
  fullyDilutedValue: null,
  volume24h: 0,
  circulatingSupply: 0,
  totalSupply: null,
  maxSupply: null,
  change1h: null,
  change24h: null,
  change7d: null,
  change30d: null,
  change90d,
  change1y: null,
  allTimeHigh: null,
  allTimeHighTime: null,
  sparkline: [],
});

describe('altSeason', () => {
  const alts = Array.from({ length: 20 }, (_, i) => asset(`ALT${i}`, 1000 - i, i < 16 ? 0.5 : -0.5));

  it('counts coins that beat Bitcoin and ignores pegged and wrapped tokens', () => {
    const s = altSeason([
      asset('BTC', 1e6, 0.1),
      asset('USDT', 1e5, 0),
      asset('WBTC', 1e5, 0.1),
      asset('STETH', 1e5, 0.9),
      ...alts,
    ])!;
    expect(s).toMatchObject({ value: 80, sample: 20, label: 'Altcoin season', btcChange: 0.1 });
  });

  it('labels the thresholds inclusively', () => {
    const with_ = (wins: number) =>
      altSeason([
        asset('BTC', 1e6, 0),
        ...Array.from({ length: 20 }, (_, i) => asset(`A${i}`, 100 - i, i < wins ? 1 : -1)),
      ])!.label;
    expect(with_(15)).toBe('Altcoin season');
    expect(with_(14)).toBe('Neutral');
    expect(with_(5)).toBe('Bitcoin season');
  });

  it('refuses to answer from too little data', () => {
    expect(altSeason(alts)).toBeNull();
    expect(altSeason([asset('BTC', 1, 0), ...alts.slice(0, 5)])).toBeNull();
    expect(altSeason([asset('BTC', 1, null), ...alts])).toBeNull();
  });
});

it('breadth counts sides and finds the median', () => {
  expect(breadth([0.1, -0.2, 0, 0.3, null])).toEqual({
    advancing: 2,
    declining: 1,
    share: 0.5,
    medianChange: 0.05,
  });
  expect(breadth([]).medianChange).toBeNaN();
});

it('fearGreedLabel covers the scale', () => {
  expect([10, 30, 50, 60, 90].map(fearGreedLabel)).toEqual([
    'Extreme fear',
    'Fear',
    'Neutral',
    'Greed',
    'Extreme greed',
  ]);
});

it('leverageHeat scales each part from calm to strained and stays in range', () => {
  const calm = { funding8h: 0, oiToMarketCap: 0, longShare: 0.5, liquidationsToOi: 0 };
  expect(leverageHeat(calm)).toMatchObject({ value: 0, label: 'Calm' });
  expect(
    leverageHeat({ funding8h: -0.01, oiToMarketCap: 1, longShare: 1, liquidationsToOi: 1 }),
  ).toMatchObject({ value: 100, label: 'Stretched' });
});

it('leverageHeat leaves out what is not known instead of guessing', () => {
  const nan = Number.NaN;
  const half = leverageHeat({ funding8h: 1, oiToMarketCap: 1, longShare: nan, liquidationsToOi: nan })!;
  expect(half.value).toBe(100);
  expect(half.parts.map((p) => p.value)).toEqual([100, 100, null, null]);
  expect(
    leverageHeat({ funding8h: nan, oiToMarketCap: nan, longShare: nan, liquidationsToOi: nan }),
  ).toBeNull();
});

describe('distribution', () => {
  it('puts edges in the bin above them and outliers in the outer bins', () => {
    const bins = distribution([-0.5, -0.02, -0.001, 0, 0.02, 0.06, 0.9, null, Number.NaN], 0.02, 0.06);
    expect(bins.map((b) => b.count)).toEqual([1, 0, 2, 1, 1, 2]);
    expect(bins[0]!.from).toBeCloseTo(-0.06);
    expect(bins.at(-1)!.to).toBeCloseTo(0.06);
  });
});

describe('aftermath', () => {
  const at = (d: number, value: number) => ({ time: d * 86_400_000, value });
  // Readings are taken at any hour of the day; closes are stamped at its start.
  const readings = [0, 1, 2, 3, 4, 5].map((d) => at(d + 0.3, d % 2 ? 80 : 20));
  const closes = [100, 100, 110, 100, 99, 100, 120].map((v, d) => at(d, v));

  it('measures the move after similar readings only', () => {
    const [two] = aftermath(readings, closes, 22, 5, [2]);
    // Days 0, 2 and 4 were read as 20: 100 → 110, 110 → 99, 99 → 120.
    expect(two).toMatchObject({ days: 2, sample: 3 });
    expect(two!.higher).toBeCloseTo(2 / 3);
    expect(two!.medianChange).toBeCloseTo(0.1);
  });

  it('skips days whose outcome is not known yet', () => {
    const [far, none] = aftermath(readings, closes, 20, 1, [4, 30]);
    expect(far!.sample).toBe(2);
    expect(none).toMatchObject({ sample: 0 });
    expect(none!.medianChange).toBeNaN();
  });
});

describe('symbols', () => {
  it('splits scale prefixes without eating real names', () => {
    expect(splitScaledBase('1000PEPE')).toEqual({ base: 'PEPE', multiplier: 1000 });
    expect(splitScaledBase('kSHIB')).toEqual({ base: 'SHIB', multiplier: 1000 });
    expect(splitScaledBase('1MBABYDOGE')).toEqual({ base: 'BABYDOGE', multiplier: 1_000_000 });
    expect(splitScaledBase('1000000MOG')).toEqual({ base: 'MOG', multiplier: 1_000_000 });
    expect(splitScaledBase('1INCH')).toEqual({ base: '1INCH', multiplier: 1 });
    expect(splitScaledBase('KAVA')).toEqual({ base: 'KAVA', multiplier: 1 });
  });

  it('knows what counts as an altcoin', () => {
    expect(['ETH', 'SOL'].every(isAltcoin)).toBe(true);
    expect(['BTC', 'USDT', 'WBTC', 'stETH'].some(isAltcoin)).toBe(false);
    // A dollar with another name, a fund, a loan and gold do not follow the market either.
    expect(['LFRAX', 'USYC', 'PC0000061', 'XAUT'].some(isAltcoin)).toBe(false);
    expect(isAltcoin('FRAX')).toBe(true);
  });
});

describe('upcomingEvents', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const events = upcomingEvents(now, 45);

  it('finds the quarterly expiry on the last Friday of the quarter', () => {
    const q = events.find((e) => e.title.startsWith('Quarterly options'))!;
    expect(new Date(q.time).toISOString()).toBe('2026-12-25T08:00:00.000Z');
  });

  it('labels monthly and weekly expiries and period closes', () => {
    const titles = new Map(events.map((e) => [new Date(e.time).toISOString().slice(0, 13), e.title]));
    expect(titles.get('2027-01-29T08')).toBe('Monthly options expiry');
    expect(titles.get('2027-01-01T08')).toBe('Weekly options expiry');
    expect(titles.get('2027-01-01T00')).toBe('Quarterly close');
    expect(titles.get('2027-02-01T00')).toBeDefined();
  });

  it('is sorted, unique and entirely in the future', () => {
    expect(events.every((e, i) => e.time > now && (i === 0 || e.time >= events[i - 1]!.time))).toBe(true);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
    expect(new Date(events[0]!.time).toISOString()).toBe('2026-12-22T16:00:00.000Z');
  });
});
