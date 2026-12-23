import { sma } from './indicators.ts';
import { DAY } from './timeframes.ts';
import type { Bar, DailyCloses } from './types.ts';

/** Daily candles as closes, one for every day. A day an exchange left out keeps the price before it. */
export function closesByDay(bars: readonly Bar[]): DailyCloses {
  const first = bars[0]?.time ?? 0;
  const closes: number[] = [];
  for (const b of bars) {
    const day = Math.round((b.time - first) / DAY);
    while (closes.length < day) closes.push(closes.at(-1)!);
    closes[day] = b.close;
  }
  return { first, closes };
}

/**
 * Bitcoin's price against its own long averages: the readings that other sites list as market cycle indicators and
 * that need nothing but daily closes. The levels that once marked a high or a low have drifted with every cycle, so
 * each reading also says on how many of all days it was lower. That keeps its meaning.
 */
export type CycleId = 'average200d' | 'average2y' | 'average200w' | 'pi' | 'ahr999';

export interface CycleReading {
  id: CycleId;
  value: number;
  /** Share of the other days on record that read lower, 0 to 1. */
  rank: number;
  /** The first day with enough history behind it. */
  since: number;
}

export interface Cycle {
  readings: CycleReading[];
  /** One value per day like the closes, NaN until there is enough history. */
  average200w: number[];
  /** Twice the 350-day average. The Pi cycle compares the 111-day average with it. */
  double350d: number[];
}

/** With fewer days than this, "lower than on most days" would say little. */
const MIN_DAYS = 365;
const GENESIS = Date.UTC(2009, 0, 3);

/** Bitcoin's price on a growth curve fitted to its age, as the AHR999 index defines it. */
export const growthCurve = (time: number): number =>
  10 ** (5.84 * Math.log10((time - GENESIS) / DAY) - 17.01);

export function bitcoinCycle({ first, closes }: DailyCloses): Cycle {
  const ratio = (a: readonly number[], b: readonly number[]) => a.map((v, i) => v / b[i]!);
  const average = (days: number) => sma(closes, days);
  const average200w = average(1_400);
  const double350d = average(350).map((v) => 2 * v);
  // The geometric mean of 200 days stands for the cost of buying a little every day.
  const saved = sma(closes.map(Math.log), 200).map(Math.exp);
  const series: [CycleId, number[]][] = [
    ['average200d', ratio(closes, average(200))],
    ['average2y', ratio(closes, average(730))],
    ['average200w', ratio(closes, average200w)],
    ['pi', ratio(average(111), double350d)],
    ['ahr999', closes.map((c, i) => (c / saved[i]!) * (c / growthCurve(first + i * DAY)))],
  ];
  const readings = series.flatMap(([id, values]): CycleReading[] => {
    const start = values.findIndex(Number.isFinite);
    const known = values.slice(start);
    const value = known.at(-1);
    if (start < 0 || value === undefined || known.length < MIN_DAYS) return [];
    const lower = known.filter((v) => v < value).length;
    return [{ id, value, rank: lower / (known.length - 1), since: first + start * DAY }];
  });
  return { readings, average200w, double350d };
}
