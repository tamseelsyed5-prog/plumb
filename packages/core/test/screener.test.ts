import { describe, expect, it } from 'vitest';
import type { AssetClass, AssetProfile, MarketRow } from '../src/index.ts';
import {
  applyFilters,
  BUILTIN_SCREENS,
  buildRow,
  COLUMN_PRESETS,
  COLUMNS,
  marketTotals,
  sortRows,
  summarizeSectors,
} from '../src/index.ts';

const profile = (p: Partial<AssetProfile>): AssetProfile => ({
  base: 'X',
  name: 'X',
  assetClass: 'crypto',
  rank: 1,
  sectors: ['L1'],
  price: 10,
  marketCap: 1000,
  fullyDilutedValue: 2000,
  volume24h: 100,
  circulatingSupply: 100,
  totalSupply: 150,
  maxSupply: 200,
  change1h: 0,
  change24h: 0.1,
  change7d: 0.2,
  change30d: null,
  change90d: null,
  change1y: null,
  allTimeHigh: 20,
  allTimeHighTime: 0,
  sparkline: [],
  ...p,
});
const row = (p: Partial<MarketRow> & { base: string }): MarketRow => ({
  ...buildRow(profile({ base: p.base })),
  ...p,
});

it('buildRow derives ratios and leaves unknowns null', () => {
  const r = buildRow(profile({}), {
    base: 'X',
    quotes: [],
    openInterest: 50,
    volume24h: 10,
    funding8h: Number.NaN,
    markPrice: 10,
    change24h: 0,
    oiToVolume: 5,
  });
  expect(r).toMatchObject({
    volumeToCap: 0.1,
    supplyIssued: 0.5,
    fromHigh: -0.5,
    oiToCap: 0.05,
    funding8h: null,
    rsi4h: null,
  });
  expect(buildRow(profile({ maxSupply: null, totalSupply: null, allTimeHigh: null }))).toMatchObject({
    supplyIssued: null,
    fromHigh: null,
    openInterest: null,
  });
});

describe('filters and sorting', () => {
  const rows = [
    row({ base: 'A', rank: 1, rsi4h: 80 }),
    row({ base: 'B', rank: 2, rsi4h: null }),
    row({ base: 'C', rank: 3, rsi4h: 20 }),
  ];

  it('excludes rows whose value is unknown', () => {
    expect(applyFilters(rows, [{ field: 'rsi4h', op: 'lt', value: 50 }]).map((r) => r.base)).toEqual(['C']);
    expect(applyFilters(rows, []).length).toBe(3);
    expect(applyFilters(rows, [], 'DeFi')).toEqual([]);
  });

  it('sorts unknown values last in both directions', () => {
    expect(sortRows(rows, 'rsi4h', 'asc').map((r) => r.base)).toEqual(['C', 'A', 'B']);
    expect(sortRows(rows, 'rsi4h', 'desc').map((r) => r.base)).toEqual(['A', 'C', 'B']);
  });

  it('puts the busiest first among those without a rank', () => {
    const stocks = [
      row({ base: 'QUIET', rank: null, volume24h: 1 }),
      row({ base: 'BUSY', rank: null, volume24h: 9 }),
    ];
    expect(sortRows([...stocks, rows[0]!], 'rank', 'asc').map((r) => r.base)).toEqual(['A', 'BUSY', 'QUIET']);
  });

  it('breaks ties by rank', () => {
    expect(
      sortRows([row({ base: 'Z', rank: 9 }), row({ base: 'Y', rank: 4 })], 'price', 'desc').map(
        (r) => r.base,
      ),
    ).toEqual(['Y', 'Z']);
  });
});

it('presets and built-in screens only refer to columns that exist', () => {
  for (const p of COLUMN_PRESETS) for (const c of p.columns) expect(COLUMNS[c]).toBeDefined();
  for (const s of BUILTIN_SCREENS) {
    for (const f of s.filters) expect(COLUMNS[f.field]).toBeDefined();
    expect(COLUMN_PRESETS.some((p) => p.id === s.preset)).toBe(true);
  }
});

it('sector change is weighted by market cap', () => {
  const [l1] = summarizeSectors([
    row({ base: 'A', marketCap: 300, change24h: 0.1 }),
    row({ base: 'B', marketCap: 100, change24h: -0.1 }),
  ]);
  expect(l1).toMatchObject({ name: 'L1', count: 2, marketCap: 400, advancing: 1, leaders: ['A', 'B'] });
  expect(l1!.change24h).toBeCloseTo(0.05, 12);
});

describe('the market as a whole', () => {
  const coin = (
    base: string,
    marketCap: number | null,
    change24h: number | null,
    assetClass: AssetClass = 'crypto',
  ) => ({ base, assetClass, marketCap, change24h, volume24h: 10 }) as const;

  it('changes by as much as all its coins together', () => {
    const t = marketTotals([coin('BTC', 110, 0.1), coin('ETH', 45, -0.1), coin('NEW', 50, null)], 7)!;
    // 100 + 50 + 50 a day ago.
    expect(t.marketCapChange24h).toBeCloseTo(205 / 200 - 1, 12);
    expect(t).toMatchObject({ marketCap: 205, volume24h: 30, activeAssets: 3, time: 7 });
    expect(t.btcDominance).toBeCloseTo(110 / 205, 12);
    expect(t.ethDominance).toBeCloseTo(45 / 205, 12);
  });

  it('counts nothing twice, and no stocks', () => {
    const all = [
      coin('BTC', 100, 0),
      coin('WBTC', 100, 0),
      coin('NVDAX', 100, 0, 'stock'),
      coin('NONE', null, 0),
    ];
    expect(marketTotals(all, 0)).toMatchObject({ marketCap: 100, btcDominance: 1, activeAssets: 1 });
    expect(marketTotals([], 0)).toBeNull();
  });
});

it('fills in from candles what the ranking does not have', () => {
  const t = { rsi1h: 1, rsi4h: 2, rsi1d: 3, volatility30d: 4, change90d: 5 };
  const own = { change1h: 0.1, change7d: 0.2, change30d: 0.3, change1y: 0.4, sparkline: [1, 2] };
  const stock = profile({ change1h: null, change7d: null });
  expect(buildRow(stock, undefined, { ...t, ...own })).toMatchObject({ ...t, ...own });
  const coin = profile({ change1h: 0.9, change7d: 0.9, change30d: 0.9, change1y: 0.9, sparkline: [9] });
  expect(buildRow(coin, undefined, { ...t, ...own })).toMatchObject({
    change1h: 0.9,
    change1y: 0.9,
    sparkline: [9],
  });
});
