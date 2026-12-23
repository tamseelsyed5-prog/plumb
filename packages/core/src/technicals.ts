import { realizedVolatility, rsi } from './indicators.ts';
import { DAY, HOUR, resample } from './timeframes.ts';
import type { AssetProfile, Bar } from './types.ts';

/** What the ranking has for coins, worked out for assets that it does not list, such as stocks. */
export type Changes = Pick<AssetProfile, 'change1h' | 'change7d' | 'change30d' | 'change1y' | 'sparkline'>;

export interface Technicals extends Partial<Changes> {
  rsi1h: number | null;
  rsi4h: number | null;
  rsi1d: number | null;
  /** Annualized, from daily closes. */
  volatility30d: number | null;
  change90d: number | null;
}

/**
 * The shape of some prices for a line 100 pixels wide: whole numbers from 0, the lowest, to 99, the highest. The
 * prices themselves would be more than half of the list of all assets.
 */
export function shapeOf(prices: readonly number[]): number[] {
  let lo = Math.min(...prices);
  let hi = Math.max(...prices);
  // What stayed within 1% is nearly flat, so a stablecoin does not look like a storm.
  const flat = (((hi + lo) / 2) * 0.01 - (hi - lo)) / 2;
  if (flat > 0) {
    lo -= flat;
    hi += flat;
  }
  return prices.map((v) => (hi > lo ? Math.round(((v - lo) / (hi - lo)) * 99) : 50));
}

/** The shape of the past week from hourly prices: every third one, ending with the last. */
export const sparklineOf = (hourly: readonly number[]): number[] =>
  shapeOf(hourly.filter((_, i) => (hourly.length - 1 - i) % 3 === 0));

/** RSI on three timeframes, 30-day volatility and 90-day change, from hourly and daily candles. */
export function computeTechnicals(hours: readonly Bar[], days: readonly Bar[]): Technicals {
  const last = (xs: number[]) => {
    const v = xs[xs.length - 1];
    return v === undefined || Number.isNaN(v) ? null : v;
  };
  const closes = days.map((b) => b.close);
  const vol = realizedVolatility(closes.slice(-31), 365);
  return {
    rsi1h: last(rsi(hours.map((b) => b.close))),
    rsi4h: last(rsi(resample(hours, '4h').map((b) => b.close))),
    rsi1d: last(rsi(closes)),
    volatility30d: closes.length > 30 && Number.isFinite(vol) ? vol : null,
    change90d: changeOver(days, 90 * DAY),
  };
}

/** Changes over the usual stretches and the closes of the past week, from candles of three sizes. */
export function computeChanges(
  minutes: readonly Bar[],
  hours: readonly Bar[],
  days: readonly Bar[],
): Changes {
  const week = (hours.at(-1)?.time ?? 0) - 7 * DAY;
  return {
    change1h: changeOver(minutes, HOUR),
    change7d: changeOver(hours, 7 * DAY),
    change30d: changeOver(days, 30 * DAY),
    change1y: changeOver(days, 365 * DAY),
    sparkline: sparklineOf(hours.filter((b) => b.time > week).map((b) => b.close)),
  };
}

/** Null when the candles do not go back that far. */
function changeOver(bars: readonly Bar[], ms: number): number | null {
  const now = bars.at(-1);
  const then = now && bars.findLast((b) => b.time <= now.time - ms);
  return then && then.close > 0 ? now.close / then.close - 1 : null;
}
