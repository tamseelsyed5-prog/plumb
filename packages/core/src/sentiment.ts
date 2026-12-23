import { clamp } from './math.ts';
import { isAltcoin } from './symbols.ts';
import { DAY } from './timeframes.ts';
import type { AssetProfile, TimeValue } from './types.ts';

export interface AltSeason {
  /** Percentage (0–100) of eligible coins that beat Bitcoin over the window. */
  value: number;
  sample: number;
  label: 'Bitcoin season' | 'Neutral' | 'Altcoin season';
  leaders: { base: string; change: number }[];
  btcChange: number;
}

/**
 * Share of the top `limit` coins, without stablecoins and wrapped tokens, that outperformed Bitcoin over 90
 * days. 75 or more is altcoin season and 25 or fewer is Bitcoin season, the thresholds CoinMarketCap uses.
 */
export function altSeason(
  assets: readonly Pick<AssetProfile, 'base' | 'assetClass' | 'marketCap' | 'change90d'>[],
  limit = 100,
): AltSeason | null {
  const btc = assets.find((a) => a.base === 'BTC');
  if (btc?.change90d == null) return null;
  const pool = assets
    .filter(
      (a) => a.assetClass === 'crypto' && isAltcoin(a.base) && a.marketCap !== null && a.change90d != null,
    )
    .sort((a, b) => b.marketCap! - a.marketCap!)
    .slice(0, limit);
  if (pool.length < 10) return null;
  const wins = pool.filter((a) => a.change90d! > btc.change90d!).length;
  const value = Math.round((wins / pool.length) * 100);
  return {
    value,
    sample: pool.length,
    label: value >= 75 ? 'Altcoin season' : value <= 25 ? 'Bitcoin season' : 'Neutral',
    leaders: pool.map((a) => ({ base: a.base, change: a.change90d! })).sort((a, b) => b.change - a.change),
    btcChange: btc.change90d,
  };
}

/** Upper ends of the bands. A reading on the edge belongs to the band above it. */
export const FEAR_GREED_BANDS = [
  { to: 25, label: 'Extreme fear' },
  { to: 45, label: 'Fear' },
  { to: 55, label: 'Neutral' },
  { to: 75, label: 'Greed' },
  { to: 100, label: 'Extreme greed' },
] as const;

export const fearGreedLabel = (v: number): string =>
  (FEAR_GREED_BANDS.find((b) => v < b.to) ?? FEAR_GREED_BANDS.at(-1)!).label;

export interface Breadth {
  advancing: number;
  declining: number;
  /** Share of assets up on the day, 0..1. */
  share: number;
  medianChange: number;
}

export function breadth(changes: readonly (number | null)[]): Breadth {
  const xs = changes.filter((c): c is number => c != null && Number.isFinite(c)).sort((a, b) => a - b);
  const advancing = xs.filter((c) => c > 0).length;
  const declining = xs.filter((c) => c < 0).length;
  return {
    advancing,
    declining,
    share: xs.length ? advancing / xs.length : 0,
    medianChange: xs.length ? median(xs) : Number.NaN,
  };
}

export interface LeverageHeatInput {
  /** OI-weighted 8 h funding across the market. */
  funding8h: number;
  /** Total OI ÷ total market cap. Only comparable while every exchange is counted. */
  oiToMarketCap: number;
  /** Share of accounts long, 0..1. */
  longShare: number;
  /** 24 h liquidations ÷ OI. */
  liquidationsToOi: number;
}

export interface LeverageHeat {
  value: number;
  label: 'Calm' | 'Normal' | 'High' | 'Stretched';
  /** Null for a part whose input is not known. */
  parts: { label: string; value: number | null }[];
}

/** Upper ends of the bands in `leverageHeat`. */
export const LEVERAGE_BANDS = [
  { to: 25, label: 'Calm' },
  { to: 50, label: 'Normal' },
  { to: 75, label: 'High' },
  { to: 100, label: 'Stretched' },
] as const;

/**
 * 0–100 reading of how stretched leverage is: the average of four parts, each scaled between a calm and a
 * strained level. Parts that are not known are left out. It describes crowding, not direction. Null when
 * nothing is known.
 */
export function leverageHeat(x: LeverageHeatInput): LeverageHeat | null {
  const scale = (v: number, calm: number, hot: number) =>
    Number.isFinite(v) ? clamp((v - calm) / (hot - calm), 0, 1) * 100 : null;
  const parts = [
    { label: 'Funding', value: scale(Math.abs(x.funding8h), 0.00005, 0.0006) },
    { label: 'Open interest to market cap', value: scale(x.oiToMarketCap, 0.02, 0.07) },
    { label: 'Accounts on one side', value: scale(Math.abs(x.longShare - 0.5), 0.02, 0.25) },
    { label: 'Liquidations', value: scale(x.liquidationsToOi, 0.001, 0.015) },
  ];
  const known = parts.flatMap((p) => p.value ?? []);
  if (!known.length) return null;
  const value = Math.round(known.reduce((a, b) => a + b, 0) / known.length);
  return { value, label: LEVERAGE_BANDS.find((b) => value <= b.to)!.label, parts };
}

export interface Bin {
  /** Lower and upper edge. The outermost bins are open-ended. */
  from: number;
  to: number;
  count: number;
}

/** How many values fall in each `width`-wide bin between ±`limit`, with everything beyond in the outer bins. */
export function distribution(values: readonly (number | null)[], width: number, limit: number): Bin[] {
  const half = Math.round(limit / width);
  const bins = Array.from({ length: 2 * half }, (_, i) => ({
    from: (i - half) * width,
    to: (i - half + 1) * width,
    count: 0,
  }));
  for (const v of values) {
    if (v === null || !Number.isFinite(v)) continue;
    // Edges such as 0.06 are not exact in binary, so allow a hair.
    const i = clamp(Math.floor(v / width + 1e-9) + half, 0, bins.length - 1);
    bins[i]!.count++;
  }
  return bins;
}

export interface Aftermath {
  days: number;
  /** Past days that qualify and have a price `days` later. */
  sample: number;
  /** Share of them after which the price was higher, 0..1. */
  higher: number;
  medianChange: number;
}

/**
 * What the price did after past days whose reading was within `within` points of `reading`. The last few days
 * are the present, not the past, so a day only counts once its outcome is known.
 */
export function aftermath(
  readings: readonly TimeValue[],
  closes: readonly TimeValue[],
  reading: number,
  within: number,
  horizons: readonly number[],
): Aftermath[] {
  const day = (t: number) => Math.floor(t / DAY);
  const price = new Map(closes.map((c) => [day(c.time), c.value]));
  const similar = readings.filter((r) => Math.abs(r.value - reading) <= within);
  return horizons.map((days) => {
    const moves = similar
      .flatMap((r) => {
        const then = price.get(day(r.time));
        const later = price.get(day(r.time) + days);
        return then && later ? [later / then - 1] : [];
      })
      .sort((a, b) => a - b);
    return {
      days,
      sample: moves.length,
      higher: moves.length ? moves.filter((m) => m > 0).length / moves.length : Number.NaN,
      medianChange: moves.length ? median(moves) : Number.NaN,
    };
  });
}

/** Of a sorted, non-empty list. */
function median(xs: readonly number[]): number {
  const mid = xs.length >> 1;
  return xs.length % 2 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
}
