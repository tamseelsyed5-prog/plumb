import type { Bar } from './types.ts';

export const TIMEFRAMES = [
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1M',
] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;

const MS: Record<Timeframe, number> = {
  '1m': MINUTE,
  '3m': 3 * MINUTE,
  '5m': 5 * MINUTE,
  '15m': 15 * MINUTE,
  '30m': 30 * MINUTE,
  '1h': HOUR,
  '2h': 2 * HOUR,
  '4h': 4 * HOUR,
  '6h': 6 * HOUR,
  '12h': 12 * HOUR,
  '1d': DAY,
  '3d': 3 * DAY,
  '1w': WEEK,
  '1M': 30 * DAY,
};

/** Nominal length. `1M` is 30 days here; use {@link barOpen} for calendar-exact boundaries. */
export const timeframeMs = (tf: Timeframe): number => MS[tf];
export const isTimeframe = (v: string): v is Timeframe => (TIMEFRAMES as readonly string[]).includes(v);

/** 1970-01-05 was the first Monday after the epoch; weekly bars open on Mondays, as venues do. */
const FIRST_MONDAY = 4 * DAY;

/** Open time of the bar that contains `time`. */
export function barOpen(time: number, tf: Timeframe): number {
  if (tf === '1M') {
    const d = new Date(time);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  }
  if (tf === '1w') return Math.floor((time - FIRST_MONDAY) / WEEK) * WEEK + FIRST_MONDAY;
  const ms = MS[tf];
  return Math.floor(time / ms) * ms;
}

/** Open time of the bar after the one that contains `time`. */
export function nextBarOpen(time: number, tf: Timeframe): number {
  if (tf === '1M') {
    const d = new Date(time);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  }
  return barOpen(time, tf) + MS[tf];
}

/** Folds finer bars into `tf`. Input must be sorted ascending; the output is too. */
export function resample(bars: readonly Bar[], tf: Timeframe): Bar[] {
  const out: Bar[] = [];
  let cur: Bar | undefined;
  for (const b of bars) {
    const t = barOpen(b.time, tf);
    if (!cur || cur.time !== t) {
      cur = { ...b, time: t };
      out.push(cur);
    } else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume;
      if (cur.takerBuyVolume !== undefined && b.takerBuyVolume !== undefined)
        cur.takerBuyVolume += b.takerBuyVolume;
      else delete cur.takerBuyVolume;
    }
  }
  return out;
}

/** Sorts by open time and keeps the last bar for each, which is the freshest when a page overlaps. */
export function normalizeBars(bars: readonly Bar[]): Bar[] {
  const byTime = new Map<number, Bar>();
  for (const b of bars) {
    if (Number.isFinite(b.time) && Number.isFinite(b.open) && Number.isFinite(b.close)) byTime.set(b.time, b);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}
