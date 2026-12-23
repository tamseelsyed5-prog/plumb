/** A scale that keeps axis labels short, and its name. The engine writes every number out in full. */
export function unitFor(values: readonly (number | null)[]): { scale: number; name: '' | 'K' | 'M' | 'B' } {
  let max = 0;
  for (const v of values) if (v !== null) max = Math.max(max, Math.abs(v));
  if (max >= 2e9) return { scale: 1e9, name: 'B' };
  if (max >= 2e6) return { scale: 1e6, name: 'M' };
  return max >= 2e3 ? { scale: 1e3, name: 'K' } : { scale: 1, name: '' };
}

/** 1, 2, 2.5 or 5 times a power of ten, near `x`. */
export function niceStep(x: number): number {
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  return Number(((m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.75 ? 2.5 : m < 7.5 ? 5 : 10) * p).toPrecision(6));
}
