import { DAY, HOUR, MINUTE } from '@plumb/core';

/** Round tick values covering the range. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const raw = (max - min) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  const out: number[] = [];
  // Counting in whole steps avoids the drift that repeated addition builds up, and rounding removes the rest.
  for (let i = Math.ceil(min / step - 1e-9); i * step <= max + step * 1e-9; i++)
    out.push(Number((i * step).toPrecision(12)) || 0);
  return out;
}

/** Round tick values for a logarithmic axis: as many of 1, 2 and 5 of each power of ten as there is room for. */
export function logTicks(min: number, max: number, count = 5): number[] {
  if (!(min > 0) || !(max > min)) return [];
  // Across less than two doublings, even steps read better.
  if (max / min < 4) return niceTicks(min, max, count);
  const from = Math.floor(Math.log10(min));
  const powers = Array.from({ length: Math.ceil(Math.log10(max)) - from + 1 }, (_, i) => from + i);
  const on = (steps: number[]) =>
    powers
      .flatMap((p) => steps.map((s) => Number((s * 10 ** p).toPrecision(1))))
      .filter((v) => v >= min && v <= max);
  const tens = on([1]);
  return (
    [on([1, 2, 5]), on([1, 3])].find((t) => t.length <= count + 1) ??
    tens.filter((_, i) => i % Math.ceil(tens.length / (count + 1)) === 0)
  );
}

/**
 * Ticks with their labels, no two of them alike. Where the range is too narrow for short labels, the full figures are
 * written out, and what would still repeat itself is left out.
 */
export function labeled(
  ticks: readonly number[],
  short: (v: number) => string,
  full = short,
): { at: number; text: string }[] {
  const brief = ticks.map((at) => ({ at, text: short(at) }));
  if (new Set(brief.map((t) => t.text)).size === ticks.length) return brief;
  return ticks
    .map((at) => ({ at, text: full(at) }))
    .filter((t, i, all) => i === 0 || t.text !== all[i - 1]!.text);
}

const STEPS = [
  MINUTE,
  5 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  3 * DAY,
  7 * DAY,
  14 * DAY,
];

/** Round clock times and calendar dates in the display time zone: the finest step that gives at most `count`. */
export function timeTicks(from: number, to: number, count: number, utc: boolean): number[] {
  if (!(to > from)) return [];
  const most = Math.max(1, Math.floor(count));
  const offset = utc ? 0 : -new Date(from).getTimezoneOffset() * MINUTE;
  for (const step of STEPS) {
    const first = Math.ceil((from + offset) / step) * step - offset;
    const n = Math.floor((to - first) / step) + 1;
    if (n <= most) return Array.from({ length: Math.max(0, n) }, (_, i) => first + i * step);
  }
  const d = new Date(from);
  const start = utc ? d.getUTCFullYear() * 12 + d.getUTCMonth() : d.getFullYear() * 12 + d.getMonth();
  for (let months = 1; ; months = months === 1 ? 2 : months === 2 ? 3 : months * 2) {
    const out: number[] = [];
    for (let m = Math.ceil(start / months) * months; out.length <= most; m += months) {
      const at = utc ? Date.UTC(Math.floor(m / 12), m % 12) : new Date(Math.floor(m / 12), m % 12).getTime();
      if (at > to) return out;
      if (at >= from) out.push(at);
    }
  }
}

export const linear =
  (d0: number, d1: number, r0: number, r1: number) =>
  (v: number): number =>
    d1 === d0 ? (r0 + r1) / 2 : r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);

/** Index of the value nearest to `x` in an ascending list. */
export function nearest(xs: readonly number[], x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && Math.abs(xs[lo - 1]! - x) <= Math.abs(xs[lo]! - x) ? lo - 1 : lo;
}

export interface Tile {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Squarified treemap. Areas are proportional to the values, which must be sorted from the largest down. */
export function treemap(values: readonly number[], width: number, height: number): Tile[] {
  const total = values.reduce((a, b) => a + b, 0);
  const out: Tile[] = [];
  if (!(total > 0) || !(width > 0) || !(height > 0)) return values.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  const areas = values.map((v) => (v / total) * width * height);
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;
  let i = 0;
  const worst = (sum: number, min: number, max: number, side: number) =>
    Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  while (i < areas.length) {
    const side = Math.min(w, h);
    let sum = areas[i]!;
    let j = i + 1;
    const max = areas[i]!;
    // Take tiles into this strip for as long as they make it squarer.
    while (
      j < areas.length &&
      worst(sum + areas[j]!, areas[j]!, max, side) <= worst(sum, areas[j - 1]!, max, side)
    )
      sum += areas[j++]!;
    const thick = side > 0 ? sum / side : 0;
    let along = 0;
    for (let k = i; k < j; k++) {
      const len = thick > 0 ? areas[k]! / thick : 0;
      out.push(w >= h ? { x, y: y + along, w: thick, h: len } : { x: x + along, y, w: len, h: thick });
      along += len;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
    i = j;
  }
  return out;
}
