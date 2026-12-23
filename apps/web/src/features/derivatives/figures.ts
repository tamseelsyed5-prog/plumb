import {
  DAY,
  DEFAULT_THRESHOLDS,
  formatDuration,
  formatFunding,
  formatPercent,
  fundingApr,
  HOUR,
  type LiquidationBucket,
  liquidationTotals,
  MINUTE,
  timeframeMs,
} from '@plumb/core';
import type { HistoryInterval, Sourced } from '@plumb/feeds';
import type { Series } from '../../charts/time-chart.tsx';
import { regroup } from '../../lib/series.ts';
import { formatTime } from '../../lib/time.ts';

/** A yearly rate from an 8-hour one. */
export const yearly = (funding8h: number): number => fundingApr(funding8h, 8);
export const formatApr = (v: number | null | undefined): string => formatPercent(v, { digits: 1 });
export const formatRate = formatFunding;

/** Who pays whom. Rates that round to zero are paid by nobody. */
export const payer = (funding8h: number): 'longs' | 'shorts' | 'nobody' =>
  Math.abs(funding8h) < 5e-7 ? 'nobody' : funding8h > 0 ? 'longs' : 'shorts';

/** Perpetuals with less open interest are too thin for their rates to say much. */
export const LIQUID = DEFAULT_THRESHOLDS.openInterestFloor;

export type Range = '24h' | '7d' | '30d';
/** Exchanges keep about a month of these figures, so there is nothing longer to offer. */
export const RANGES: Record<
  Range,
  { label: string; words: string; interval: HistoryInterval; limit: number }
> = {
  '24h': { label: '24H', words: '24 hours', interval: '15m', limit: 97 },
  '7d': { label: '7D', words: '7 days', interval: '1h', limit: 169 },
  '30d': { label: '30D', words: '30 days', interval: '4h', limit: 181 },
};

/**
 * How to word the time that figures cover. A young market, or an exchange that keeps less, has them for only a
 * part of the range, and then the words name its beginning.
 */
export function spanOf(range: Range, since: number | undefined, now = Date.now()) {
  const { words, interval, limit } = RANGES[range];
  const asked = (limit - 1) * timeframeMs(interval);
  if (since === undefined || now - since > 0.9 * asked)
    return {
      over: `over ${words}`,
      within: `in ${words}`,
      ago: `${words} ago`,
      short: words.replace(' hours', 'h').replace(' days', 'd'),
    };
  const start = asked > DAY ? formatTime(since, 'day') : formatTime(since, 'time');
  return {
    over: `since ${start}`,
    within: `since ${start}`,
    ago: `${asked > DAY ? 'on' : 'at'} ${start}`,
    short: `Since ${start}`,
  };
}

/** What to ask for to use `liquidationWindow`. */
export const LAST_DAY = { interval: '15m', limit: 97 } as const;

/**
 * Liquidations over a window, in words that stay true when only a part of it was recorded. Exchanges offer no
 * history, so without a server the record starts when the app opens, and it has breaks while a computer sleeps.
 */
export function liquidationWindow(
  q: Sourced<LiquidationBucket[]> | undefined,
  hours: number,
  now = Date.now(),
) {
  if (!q) return null;
  const step = timeframeMs(LAST_DAY.interval);
  const from = now - hours * HOUR;
  const began = Math.max(from, q.since ?? from);
  // Buckets are named by their start. The one the window begins in counts, which overstates it by a sliver.
  const rows = q.data.filter((b) => b.time > from - step);
  let end = began;
  let lost = 0;
  for (const b of rows) {
    lost += Math.max(0, b.time - end);
    end = b.time + step;
  }
  lost += Math.max(0, now - end);
  const recorded = now - began - lost;
  const whole = recorded >= 0.95 * hours * HOUR;
  const length = formatDuration(Math.round(recorded / (5 * MINUTE)) * 5 * MINUTE);
  const since = lost <= 0.05 * (now - began) && `since ${formatTime(began)}`;
  return {
    ...liquidationTotals(rows),
    whole,
    /** For a sentence: "$2M was liquidated since 09:00". */
    words: whole
      ? `in ${hours === 1 ? 'the last hour' : `the last ${hours} hours`}`
      : since || `in ${length} of recording`,
    /** What to add to the name of the window. */
    note: whole ? null : since || `${length} recorded`,
  };
}

/**
 * Both sides of a chart with at least `count` bars, each `step` long. Time that nobody recorded keeps its place on
 * the axis, without figures.
 */
export function liquidationSeries(
  q: Sourced<LiquidationBucket[]> | undefined,
  step: number,
  count: number,
): Series[] {
  const known = new Map(regroup(q?.data ?? [], step).map((b) => [b.time, b]));
  const times: number[] = [];
  if (known.size) {
    const first = Math.min(...known.keys());
    const last = Math.max(...known.keys());
    for (let t = Math.min(first, last - (count - 1) * step); t <= last; t += step) times.push(t);
  }
  const of = (side: 'long' | 'short') =>
    times.map((time) => ({ time, value: known.get(time)?.[side] ?? Number.NaN }));
  return [
    { id: 'short', label: 'Shorts', color: 'var(--up)', points: of('short') },
    { id: 'long', label: 'Longs', color: 'var(--down)', points: of('long') },
  ];
}

/** For `Async`: what to say where a chart of liquidations would be blank. */
export const noLiquidations = {
  when: (q: Sourced<LiquidationBucket[]>) => q.data.every((b) => !b.long && !b.short),
  title: 'No liquidations recorded',
  detail: 'Exchanges do not publish past ones, so they are counted here as they happen.',
};
