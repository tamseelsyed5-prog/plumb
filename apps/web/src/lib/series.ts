import { barOpen, type LiquidationBucket, type Timeframe, type TimeValue, timeframeMs } from '@plumb/core';
import type { HistoryInterval } from '@plumb/feeds';

/** The last reading at the end of each bar. Null before the first one. */
export function asOf(
  points: readonly TimeValue[],
  opens: readonly number[],
  length: number,
): (number | null)[] {
  let j = -1;
  return opens.map((t) => {
    while (j + 1 < points.length && points[j + 1]!.time <= t + length) j++;
    return j < 0 ? null : points[j]!.value;
  });
}

function combine(series: readonly (readonly TimeValue[])[], how: (values: number[]) => number): TimeValue[] {
  const filled = series.filter((s) => s.length);
  if (!filled.length) return [];
  // Start where every source has begun, so one that starts later never looks like a jump.
  const from = Math.max(...filled.map((s) => s[0]!.time));
  const times = [...new Set(filled.flatMap((s) => s.map((p) => p.time)))]
    .filter((t) => t >= from)
    .sort((a, b) => a - b);
  const columns = filled.map((s) => asOf(s, times, 0));
  return times.map((time, i) => ({ time, value: how(columns.map((c) => c[i]!)) }));
}
export const sumSeries = (series: readonly (readonly TimeValue[])[]): TimeValue[] =>
  combine(series, (v) => v.reduce((a, b) => a + b, 0));
export const meanSeries = (series: readonly (readonly TimeValue[])[]): TimeValue[] =>
  combine(series, (v) => v.reduce((a, b) => a + b, 0) / v.length);

/** Adds liquidation buckets to the bars that contain them. */
export function intoBars(buckets: readonly LiquidationBucket[], opens: readonly number[], tf: Timeframe) {
  const at = new Map(opens.map((t, i) => [t, i]));
  const long = new Array<number | null>(opens.length).fill(null);
  const short = new Array<number | null>(opens.length).fill(null);
  for (const b of buckets) {
    const i = at.get(barOpen(b.time, tf));
    if (i === undefined) continue;
    long[i] = (long[i] ?? 0) + b.long;
    short[i] = (short[i] ?? 0) + b.short;
  }
  return { long, short };
}

/** Liquidation buckets added up into longer ones. */
export function regroup(buckets: readonly LiquidationBucket[], step: number): LiquidationBucket[] {
  const out: LiquidationBucket[] = [];
  for (const b of buckets) {
    const time = Math.floor(b.time / step) * step;
    const last = out.at(-1);
    if (last?.time === time) {
      last.long += b.long;
      last.short += b.short;
    } else out.push({ time, long: b.long, short: b.short });
  }
  return out;
}

/** The finest published resolution that is not finer than the chart needs. */
export function historyInterval(tf: Timeframe): HistoryInterval {
  const ms = timeframeMs(tf);
  if (ms < timeframeMs('15m')) return '5m';
  if (ms < timeframeMs('1h')) return '15m';
  if (ms < timeframeMs('4h')) return '1h';
  if (ms < timeframeMs('1d')) return '4h';
  return '1d';
}

/**
 * The same series on one list of times, starting where every source has begun. Totals drawn from them do not
 * dip when one exchange reports a few seconds later than the others.
 */
export function together<S extends { points: readonly TimeValue[] }>(series: readonly S[]): S[] {
  const filled = series.filter((s) => s.points.length);
  if (!filled.length) return [];
  const from = Math.max(...filled.map((s) => s.points[0]!.time));
  const times = [...new Set(filled.flatMap((s) => s.points.map((p) => p.time)))]
    .filter((t) => t >= from)
    .sort((a, b) => a - b);
  return filled.map((s) => {
    const values = asOf(s.points, times, 0);
    return { ...s, points: times.map((time, i) => ({ time, value: values[i]! })) };
  });
}
