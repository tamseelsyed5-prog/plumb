import type { Bar } from '../src/index.ts';

/** Bars from closes: each opens at the previous close, with highs and lows at the body unless widened. */
export function barsFrom(
  closes: number[],
  opts: { step?: number; wick?: number; volume?: number; start?: number } = {},
): Bar[] {
  const step = opts.step ?? 3_600_000;
  const wick = opts.wick ?? 0;
  return closes.map((close, i) => {
    const open = i === 0 ? close : closes[i - 1]!;
    return {
      time: (opts.start ?? 0) + i * step,
      open,
      high: Math.max(open, close) * (1 + wick),
      low: Math.min(open, close) * (1 - wick),
      close,
      volume: opts.volume ?? 1,
    };
  });
}
