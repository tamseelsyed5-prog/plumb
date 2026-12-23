import type { Bar } from './types.ts';

/**
 * Series indicators for screening, alerts and backtests. Each returns an array aligned to its input, with
 * NaN until enough history exists. The chart computes its own studies; these run where there is no chart.
 */

export function sma(xs: readonly number[], period: number): number[] {
  const out = new Array<number>(xs.length).fill(Number.NaN);
  let s = 0;
  for (let i = 0; i < xs.length; i++) {
    s += xs[i]!;
    if (i >= period) s -= xs[i - period]!;
    if (i >= period - 1) out[i] = s / period;
  }
  return out;
}

/** Seeded with the SMA of the first `period` values, the convention charting platforms share. */
export function ema(xs: readonly number[], period: number): number[] {
  const out = new Array<number>(xs.length).fill(Number.NaN);
  if (xs.length < period) return out;
  const k = 2 / (period + 1);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += xs[i]! / period;
  out[period - 1] = prev;
  for (let i = period; i < xs.length; i++) {
    prev = xs[i]! * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's RSI. A series with no losses reads 100 and a flat one reads 50. */
export function rsi(closes: readonly number[], period = 14): number[] {
  const out = new Array<number>(closes.length).fill(Number.NaN);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  const read = () => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  out[period] = read();
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = read();
  }
  return out;
}

export function atr(bars: readonly Bar[], period = 14): number[] {
  const out = new Array<number>(bars.length).fill(Number.NaN);
  if (bars.length <= period) return out;
  const tr = (i: number) => {
    const b = bars[i]!;
    const pc = bars[i - 1]!.close;
    return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
  };
  let a = 0;
  for (let i = 1; i <= period; i++) a += tr(i) / period;
  out[period] = a;
  for (let i = period + 1; i < bars.length; i++) {
    a = (a * (period - 1) + tr(i)) / period;
    out[i] = a;
  }
  return out;
}

export interface Macd {
  macd: number[];
  signal: number[];
  histogram: number[];
}

export function macd(closes: readonly number[], fast = 12, slow = 26, signalPeriod = 9): Macd {
  const f = ema(closes, fast);
  const s = ema(closes, slow);
  const line = closes.map((_, i) => f[i]! - s[i]!);
  const start = slow - 1;
  const sig = ema(line.slice(start), signalPeriod);
  const signal = closes.map((_, i) => (i < start ? Number.NaN : (sig[i - start] ?? Number.NaN)));
  return { macd: line, signal, histogram: line.map((v, i) => v - signal[i]!) };
}

export interface Bands {
  middle: number[];
  upper: number[];
  lower: number[];
}

/** Population standard deviation, as John Bollinger defined the bands. */
export function bollinger(closes: readonly number[], period = 20, mult = 2): Bands {
  const middle = sma(closes, period);
  const upper = new Array<number>(closes.length).fill(Number.NaN);
  const lower = upper.slice();
  for (let i = period - 1; i < closes.length; i++) {
    const m = middle[i]!;
    let v = 0;
    for (let j = i - period + 1; j <= i; j++) v += (closes[j]! - m) ** 2;
    const d = mult * Math.sqrt(v / period);
    upper[i] = m + d;
    lower[i] = m - d;
  }
  return { middle, upper, lower };
}

/** Highest high / lowest low of the `period` bars before each bar (the bar itself is excluded). */
export function priorExtremes(bars: readonly Bar[], period: number): { high: number[]; low: number[] } {
  const high = new Array<number>(bars.length).fill(Number.NaN);
  const low = high.slice();
  for (let i = period; i < bars.length; i++) {
    let h = Number.NEGATIVE_INFINITY;
    let l = Number.POSITIVE_INFINITY;
    for (let j = i - period; j < i; j++) {
      h = Math.max(h, bars[j]!.high);
      l = Math.min(l, bars[j]!.low);
    }
    high[i] = h;
    low[i] = l;
  }
  return { high, low };
}

/** Annualized volatility of log returns, given how many bars make a year. */
export function realizedVolatility(closes: readonly number[], barsPerYear: number): number {
  if (closes.length < 3) return Number.NaN;
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i]! / closes[i - 1]!));
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v * barsPerYear);
}

/** Running sum of taker buys minus taker sells. Bars without taker data contribute nothing. */
export function cumulativeVolumeDelta(bars: readonly Bar[]): number[] {
  let c = 0;
  return bars.map((b) => {
    if (b.takerBuyVolume !== undefined) c += 2 * b.takerBuyVolume - b.volume;
    return c;
  });
}
