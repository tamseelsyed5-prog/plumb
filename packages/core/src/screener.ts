import type { AssetDerivatives } from './derivatives.ts';
import { isWrapped } from './symbols.ts';
import type { Technicals } from './technicals.ts';
import type { AssetClass, AssetProfile, GlobalStats } from './types.ts';

/** Everything known about one asset, from ranking, derivatives and technicals. One row in the Markets table. */
export interface MarketRow {
  base: string;
  name: string;
  assetClass: AssetClass;
  rank: number | null;
  imageUrl?: string;
  sectors: string[];
  sparkline: number[];
  price: number;
  change1h: number | null;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
  change90d: number | null;
  change1y: number | null;
  marketCap: number | null;
  fullyDilutedValue: number | null;
  volume24h: number;
  volumeToCap: number | null;
  circulatingSupply: number | null;
  /** Circulating ÷ max (or total) supply. */
  supplyIssued: number | null;
  fromHigh: number | null;
  openInterest: number | null;
  funding8h: number | null;
  futuresVolume24h: number | null;
  oiToCap: number | null;
  rsi1h: number | null;
  rsi4h: number | null;
  rsi1d: number | null;
  volatility30d: number | null;
}

/** What the ranking says comes first. Candles fill in what it does not have. */
export function buildRow(a: AssetProfile, d?: AssetDerivatives, t?: Technicals): MarketRow {
  const cap = a.maxSupply ?? a.totalSupply;
  return {
    base: a.base,
    name: a.name,
    assetClass: a.assetClass,
    rank: a.rank,
    imageUrl: a.imageUrl,
    sectors: a.sectors,
    sparkline: a.sparkline.length ? a.sparkline : (t?.sparkline ?? []),
    price: a.price,
    change1h: a.change1h ?? t?.change1h ?? null,
    change24h: a.change24h,
    change7d: a.change7d ?? t?.change7d ?? null,
    change30d: a.change30d ?? t?.change30d ?? null,
    change90d: a.change90d ?? t?.change90d ?? null,
    change1y: a.change1y ?? t?.change1y ?? null,
    marketCap: a.marketCap,
    fullyDilutedValue: a.fullyDilutedValue,
    volume24h: a.volume24h,
    volumeToCap: a.marketCap ? a.volume24h / a.marketCap : null,
    circulatingSupply: a.circulatingSupply,
    supplyIssued: cap && a.circulatingSupply !== null ? Math.min(1, a.circulatingSupply / cap) : null,
    fromHigh: a.allTimeHigh ? a.price / a.allTimeHigh - 1 : null,
    openInterest: d?.openInterest ?? null,
    funding8h: d && Number.isFinite(d.funding8h) ? d.funding8h : null,
    futuresVolume24h: d?.volume24h ?? null,
    oiToCap: d && a.marketCap ? d.openInterest / a.marketCap : null,
    rsi1h: t?.rsi1h ?? null,
    rsi4h: t?.rsi4h ?? null,
    rsi1d: t?.rsi1d ?? null,
    volatility30d: t?.volatility30d ?? null,
  };
}

export type ColumnFormat = 'price' | 'usd' | 'percent' | 'share' | 'funding' | 'number' | 'supply';

export interface ColumnDef {
  id: NumericField;
  label: string;
  /** Used in filters and tooltips where the short label lacks context. */
  title: string;
  format: ColumnFormat;
  help: string;
  /** Colored by sign. */
  signed?: boolean;
}

export type NumericField = {
  [K in keyof MarketRow]-?: MarketRow[K] extends number | null ? K : never;
}[keyof MarketRow];

const col = (
  id: NumericField,
  label: string,
  format: ColumnFormat,
  help: string,
  extra: Partial<ColumnDef> = {},
): ColumnDef => ({
  id,
  label,
  title: extra.title ?? label,
  format,
  help,
  ...extra,
});

export const COLUMNS: Record<NumericField, ColumnDef> = {
  rank: col('rank', '#', 'number', 'Position by market capitalization.', { title: 'Rank' }),
  price: col('price', 'Price', 'price', 'Last spot price in US dollars.'),
  change1h: col('change1h', '1h', 'percent', 'Price change over 1 hour.', {
    signed: true,
    title: '1h change',
  }),
  change24h: col('change24h', '24h', 'percent', 'Price change over 24 hours.', {
    signed: true,
    title: '24h change',
  }),
  change7d: col('change7d', '7d', 'percent', 'Price change over 7 days.', {
    signed: true,
    title: '7d change',
  }),
  change30d: col('change30d', '30d', 'percent', 'Price change over 30 days.', {
    signed: true,
    title: '30d change',
  }),
  change90d: col('change90d', '90d', 'percent', 'Price change over 90 days.', {
    signed: true,
    title: '90d change',
  }),
  change1y: col('change1y', '1y', 'percent', 'Price change over 1 year.', {
    signed: true,
    title: '1y change',
  }),
  marketCap: col('marketCap', 'Market cap', 'usd', 'Price × circulating supply.'),
  fullyDilutedValue: col('fullyDilutedValue', 'FDV', 'usd', 'Price × maximum supply.', {
    title: 'Fully diluted value',
  }),
  volume24h: col('volume24h', 'Volume 24h', 'usd', 'Spot volume over 24 hours.'),
  volumeToCap: col(
    'volumeToCap',
    'Vol / cap',
    'share',
    'Daily volume as a share of market cap. Higher means more turnover.',
    { title: 'Volume to market cap' },
  ),
  circulatingSupply: col('circulatingSupply', 'Circulating', 'supply', 'Units in public circulation.', {
    title: 'Circulating supply',
  }),
  supplyIssued: col('supplyIssued', 'Issued', 'share', 'Circulating supply as a share of the maximum.', {
    title: 'Supply issued',
  }),
  fromHigh: col('fromHigh', 'From high', 'percent', 'Distance below the all-time high.', {
    signed: true,
    title: 'From all-time high',
  }),
  openInterest: col(
    'openInterest',
    'Open interest',
    'usd',
    'Value of open perpetual contracts across exchanges.',
  ),
  funding8h: col(
    'funding8h',
    'Funding 8h',
    'funding',
    'Average funding, weighted by open interest. Positive: longs pay shorts.',
    { signed: true },
  ),
  futuresVolume24h: col(
    'futuresVolume24h',
    'Futures vol',
    'usd',
    'Perpetual volume over 24 hours across exchanges.',
    { title: 'Futures volume 24h' },
  ),
  oiToCap: col(
    'oiToCap',
    'OI / cap',
    'share',
    'Open interest as a share of market cap. Higher means more leverage relative to size.',
    { title: 'Open interest to market cap' },
  ),
  rsi1h: col(
    'rsi1h',
    'RSI 1h',
    'number',
    '14-period RSI on 1-hour candles. Above 70 is overbought, below 30 oversold.',
  ),
  rsi4h: col('rsi4h', 'RSI 4h', 'number', '14-period RSI on 4-hour candles.'),
  rsi1d: col('rsi1d', 'RSI 1d', 'number', '14-period RSI on daily candles.'),
  volatility30d: col(
    'volatility30d',
    'Vol. 30d',
    'share',
    'Annualized volatility of daily returns over 30 days.',
    { title: '30d volatility' },
  ),
};

export interface ColumnPreset {
  id: string;
  label: string;
  columns: NumericField[];
}

/** Ranking, screening and futures views of the same universe: one table instead of three separate pages. */
export const COLUMN_PRESETS: readonly ColumnPreset[] = [
  {
    id: 'overview',
    label: 'Overview',
    columns: ['price', 'change1h', 'change24h', 'change7d', 'marketCap', 'volume24h'],
  },
  {
    id: 'performance',
    label: 'Performance',
    columns: ['price', 'change24h', 'change7d', 'change30d', 'change90d', 'change1y', 'fromHigh'],
  },
  {
    id: 'derivatives',
    label: 'Derivatives',
    columns: ['price', 'change24h', 'openInterest', 'oiToCap', 'funding8h', 'futuresVolume24h'],
  },
  {
    id: 'technicals',
    label: 'Technicals',
    columns: ['price', 'change24h', 'rsi1h', 'rsi4h', 'rsi1d', 'volatility30d'],
  },
  {
    id: 'supply',
    label: 'Supply',
    columns: ['price', 'marketCap', 'fullyDilutedValue', 'circulatingSupply', 'supplyIssued', 'volumeToCap'],
  },
];

export interface ScreenFilter {
  field: NumericField;
  op: 'gt' | 'lt';
  value: number;
}

export interface Screen {
  id: string;
  name: string;
  filters: ScreenFilter[];
  sector?: string;
  sort?: { field: NumericField; dir: 'asc' | 'desc' };
  preset?: string;
}

/** Starting points that show what combining the three data sets can do. */
export const BUILTIN_SCREENS: readonly Screen[] = [
  {
    id: 'gainers',
    name: 'Top gainers',
    filters: [{ field: 'marketCap', op: 'gt', value: 50e6 }],
    sort: { field: 'change24h', dir: 'desc' },
    preset: 'overview',
  },
  {
    id: 'losers',
    name: 'Top losers',
    filters: [{ field: 'marketCap', op: 'gt', value: 50e6 }],
    sort: { field: 'change24h', dir: 'asc' },
    preset: 'overview',
  },
  {
    id: 'oversold',
    name: 'Oversold with volume',
    filters: [
      { field: 'rsi4h', op: 'lt', value: 35 },
      { field: 'volumeToCap', op: 'gt', value: 0.03 },
    ],
    sort: { field: 'rsi4h', dir: 'asc' },
    preset: 'technicals',
  },
  {
    id: 'crowded-longs',
    name: 'Crowded longs',
    filters: [
      { field: 'funding8h', op: 'gt', value: 0.0001 },
      { field: 'oiToCap', op: 'gt', value: 0.03 },
    ],
    sort: { field: 'funding8h', dir: 'desc' },
    preset: 'derivatives',
  },
  {
    id: 'crowded-shorts',
    name: 'Crowded shorts',
    filters: [{ field: 'funding8h', op: 'lt', value: 0 }],
    sort: { field: 'funding8h', dir: 'asc' },
    preset: 'derivatives',
  },
];

/** Rows missing a filtered value are excluded: an unknown RSI is not evidence of a low one. */
export function applyFilters(
  rows: readonly MarketRow[],
  filters: readonly ScreenFilter[],
  sector?: string,
): MarketRow[] {
  return rows.filter(
    (r) =>
      (!sector || r.sectors.includes(sector)) &&
      filters.every((f) => {
        const v = r[f.field];
        return v !== null && Number.isFinite(v) && (f.op === 'gt' ? v > f.value : v < f.value);
      }),
  );
}

/** Missing values sort last in both directions. */
export function sortRows(rows: readonly MarketRow[], field: NumericField, dir: 'asc' | 'desc'): MarketRow[] {
  const s = dir === 'asc' ? 1 : -1;
  const ok = (v: number | null): v is number => v !== null && Number.isFinite(v);
  // Stocks and commodities have no rank, so the busiest come first among them.
  const byRank = (a: MarketRow, b: MarketRow) =>
    (a.rank ?? Number.POSITIVE_INFINITY) - (b.rank ?? Number.POSITIVE_INFINITY) || b.volume24h - a.volume24h;
  return [...rows].sort((a, b) => {
    const x = a[field];
    const y = b[field];
    if (!ok(x)) return ok(y) ? 1 : byRank(a, b);
    if (!ok(y)) return -1;
    return x === y ? byRank(a, b) : (x - y) * s;
  });
}

export interface SectorSummary {
  name: string;
  count: number;
  marketCap: number;
  volume24h: number;
  /** Cap-weighted. */
  change24h: number;
  change7d: number;
  advancing: number;
  leaders: string[];
}

export function summarizeSectors(rows: readonly MarketRow[]): SectorSummary[] {
  const map = new Map<string, MarketRow[]>();
  for (const r of rows) {
    for (const s of r.sectors) {
      const g = map.get(s);
      if (g) g.push(r);
      else map.set(s, [r]);
    }
  }
  return [...map]
    .map(([name, rs]) => {
      const cap = rs.reduce((a, r) => a + (r.marketCap ?? 0), 0);
      const weighted = (f: 'change24h' | 'change7d') =>
        cap ? rs.reduce((a, r) => a + (r[f] ?? 0) * (r.marketCap ?? 0), 0) / cap : 0;
      return {
        name,
        count: rs.length,
        marketCap: cap,
        volume24h: rs.reduce((a, r) => a + r.volume24h, 0),
        change24h: weighted('change24h'),
        change7d: weighted('change7d'),
        advancing: rs.filter((r) => (r.change24h ?? 0) > 0).length,
        leaders: [...rs]
          .sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0))
          .slice(0, 3)
          .map((r) => r.base),
      };
    })
    .sort((a, b) => b.marketCap - a.marketCap);
}

/**
 * All coins taken together. Wrapped ones are left out, because the coins they stand for are counted already.
 * Null when no market cap is known.
 */
export function marketTotals(
  assets: readonly Pick<AssetProfile, 'base' | 'assetClass' | 'marketCap' | 'volume24h' | 'change24h'>[],
  time: number,
): GlobalStats | null {
  const coins = assets.filter((a) => a.assetClass === 'crypto' && a.marketCap && !isWrapped(a.base));
  const total = (f: (a: (typeof coins)[number]) => number) => coins.reduce((s, a) => s + f(a), 0);
  const marketCap = total((a) => a.marketCap!);
  if (!marketCap) return null;
  const dayAgo = total((a) => a.marketCap! / Math.max(1 + (a.change24h ?? 0), 1e-6));
  const share = (base: string) => (coins.find((a) => a.base === base)?.marketCap ?? 0) / marketCap;
  return {
    marketCap,
    marketCapChange24h: marketCap / dayAgo - 1,
    volume24h: total((a) => a.volume24h),
    btcDominance: share('BTC'),
    ethDominance: share('ETH'),
    activeAssets: coins.length,
    time,
  };
}
