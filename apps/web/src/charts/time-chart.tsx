import type { TimeValue } from '@plumb/core';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useMemo, useRef, useState } from 'react';
import { useSize } from '../lib/hooks.ts';
import { axisTimes, formatTime, styleFor, useUtc } from '../lib/time.ts';
import type { TableTwin } from './frame.tsx';
import { labeled, linear, logTicks, nearest, niceTicks, timeTicks } from './scale.ts';

export interface Series {
  id: string;
  label: string;
  /** Any CSS color, usually a token. */
  color: string;
  points: readonly TimeValue[];
  /** Holds each value until the next one, for amounts that change at moments and not in between. */
  step?: boolean;
  /** Draws a dashed line, for a second mark of difference where colors are close. */
  dash?: boolean;
}

export type Shape =
  /** Compare several measures of the same kind. */
  | 'line'
  /** One measure. */
  | 'area'
  /** Parts of a whole over time. */
  | 'stack'
  /** Totals per interval, split into parts. */
  | 'bars'
  /** Two opposing amounts: the first series rises from zero and the second falls. */
  | 'mirror'
  /** Amounts that can be positive or negative. */
  | 'signed';

export interface Cursor {
  time: number | null;
  set(time: number | null): void;
}
/** One crosshair for several charts. */
export function useCursor(): Cursor {
  const [time, set] = useState<number | null>(null);
  return useMemo(() => ({ time, set }), [time]);
}
/** Wide enough for the longest label, so charts that share a cursor share their right edge too. */
const SHARED_AXIS = 62;

interface Reference {
  value: number;
  label: string;
  /** Puts the label under the line, where a floor leaves more room than above it. */
  below?: boolean;
}

const PAD_TOP = 10;
const AXIS_H = 22;

interface Aligned {
  times: number[];
  /** One list per series, in the order given. Null where a series has no value. */
  values: (number | null)[][];
}

export function align(series: readonly Series[]): Aligned {
  const times = [...new Set(series.flatMap((s) => s.points.map((p) => p.time)))].sort((a, b) => a - b);
  const index = new Map(times.map((t, i) => [t, i]));
  const values = series.map((s) => {
    const col = new Array<number | null>(times.length).fill(null);
    for (const p of s.points) if (Number.isFinite(p.value)) col[index.get(p.time)!] = p.value;
    return col;
  });
  return { times, values };
}

/** Stretches of time in which no series has a value, as their first and last position. */
export function gapsIn({ times, values }: Aligned): [number, number][] {
  const out: [number, number][] = [];
  times.forEach((_, i) => {
    if (values.some((v) => v[i] !== null)) return;
    const last = out.at(-1);
    if (last?.[1] === i - 1) last[1] = i;
    else out.push([i, i]);
  });
  return out;
}

/** The table twin of a time chart, newest first. */
export const timeTable = (series: readonly Series[], format: (v: number) => string) => (): TableTwin => {
  const { times, values } = align(series);
  const style = styleFor((times.at(-1) ?? 0) - (times[0] ?? 0));
  return {
    head: ['Time', ...series.map((s) => s.label)],
    rows: times.map((t, i) => [new Date(t).toISOString(), ...values.map((v) => v[i] ?? null)]).reverse(),
    show: (v, c) =>
      v === null ? '–' : c === 0 ? formatTime(Date.parse(String(v)), style) : format(Number(v)),
  };
};

export function TimeChart({
  series,
  shape = 'line',
  height = 240,
  format,
  axisFormat = format,
  label,
  references = [],
  domain,
  zero,
  log,
  showTotal,
  missing,
  labels,
  cursor,
}: {
  series: readonly Series[];
  shape?: Shape;
  height?: number;
  format(v: number): string;
  axisFormat?(v: number): string;
  /** What the chart shows, for people who cannot see it. */
  label: string;
  references?: readonly Reference[];
  domain?: readonly [number, number];
  /** Include zero in a line chart's range. */
  zero?: boolean;
  /** Equal distances are equal percentages. For lines above zero that grow many times over. */
  log?: boolean;
  /** Adds a sum to the tooltip. */
  showTotal?: boolean;
  /** Marks times without figures and says why. For bars, where nothing drawn could be mistaken for zero. */
  missing?: string;
  /** Replaces the plain time in the tooltip. */
  labels?(time: number): ReactNode;
  /** Charts of the same period given the same cursor move their crosshairs together and line up their edges. */
  cursor?: Cursor;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { width } = useSize(box);
  const utc = useUtc();
  const [own, setOwn] = useState<number | null>(null);
  const data = useMemo(() => align(series), [series]);
  const hover = !cursor
    ? own
    : cursor.time === null || !data.times.length
      ? null
      : nearest(data.times, cursor.time);
  const setHover = (i: number | null) =>
    cursor ? cursor.set(i === null ? null : (data.times[i] ?? null)) : setOwn(i);
  const n = data.times.length;
  const barLike = shape === 'bars' || shape === 'mirror' || shape === 'signed';
  const shared = cursor !== undefined;

  const plot = useMemo(() => {
    if (!width || !n) return null;
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      data.values.forEach((v, si) => {
        const x = v[i];
        if (x == null) return;
        if (shape === 'stack' || shape === 'bars') sum += x;
        else {
          const y = shape === 'mirror' && si === 1 ? -x : x;
          lo = Math.min(lo, y);
          hi = Math.max(hi, y);
        }
      });
      if (shape === 'stack' || shape === 'bars') hi = Math.max(hi, sum);
    }
    if (shape !== 'line' && shape !== 'area') {
      lo = Math.min(0, Number.isFinite(lo) ? lo : 0);
      hi = Math.max(0, hi);
    } else {
      for (const r of references) {
        lo = Math.min(lo, r.value);
        hi = Math.max(hi, r.value);
      }
      if (zero) {
        lo = Math.min(lo, 0);
        hi = Math.max(hi, 0);
      }
      if (log) {
        const pad = (hi / lo) ** 0.04;
        lo /= pad;
        hi *= pad;
      } else {
        const pad = (hi - lo || Math.abs(hi) || 1) * 0.06;
        lo -= zero && lo === 0 ? 0 : pad;
        hi += zero && hi === 0 ? 0 : pad;
      }
    }
    if (domain) [lo, hi] = domain;
    if (!(hi > lo)) hi = lo + 1;
    const h = height - AXIS_H;
    const yTicks = labeled(
      (log ? logTicks : niceTicks)(lo, hi, Math.max(3, Math.round(h / 52))),
      axisFormat,
      format,
    );
    const axisW = shared
      ? SHARED_AXIS
      : Math.min(84, 14 + Math.max(...yTicks.map((t) => t.text.length)) * 6.4);
    const w = Math.max(10, width - axisW);
    const t0 = data.times[0]!;
    const t1 = data.times[n - 1]!;
    // Bars need half a slot of room on each side, or the first and last would be cut.
    const slot = barLike ? w / n : 0;
    const x = linear(t0, t1, slot / 2, w - slot / 2);
    const xs = data.times.map(x);
    const height0 = log ? linear(Math.log(lo), Math.log(hi), h, PAD_TOP) : linear(lo, hi, h, PAD_TOP);
    const y = log ? (v: number) => height0(Math.log(v)) : height0;
    const xTicks = timeTicks(t0, t1, Math.max(2, Math.floor(w / 84)), utc);
    return {
      w,
      h,
      x,
      xs,
      y,
      yTicks,
      xTicks,
      xLabels: axisTimes(xTicks, t1 - t0),
      slot,
      span: t1 - t0,
      lo,
      hi,
    };
  }, [
    data,
    n,
    width,
    height,
    shape,
    references,
    domain,
    zero,
    log,
    utc,
    format,
    axisFormat,
    barLike,
    shared,
  ]);

  const marks = useMemo(() => {
    if (!plot) return null;
    const { xs, y, slot } = plot;
    if (barLike) {
      const gap = slot > 6 ? 2 : slot > 3 ? 1 : 0;
      const bw = Math.min(24, Math.max(1, slot - gap));
      const cap = bw >= 8 ? Math.min(4, bw / 3) : bw >= 4 ? 1.5 : 0;
      const out: ReactNode[] = [];
      data.times.forEach((t, i) => {
        let up = 0;
        const parts = data.values.map((v, si) => ({ si, v: v[i] ?? 0 })).filter((p) => p.v !== 0);
        parts.forEach((p, k) => {
          const negative = shape === 'mirror' ? p.si === 1 : p.v < 0;
          const size = Math.abs(p.v);
          const from = negative || shape !== 'bars' ? 0 : up;
          const y0 = y(negative ? -0 : from);
          let y1 = y(negative ? -size : from + size);
          if (!negative) up += size;
          // A hair of surface between stacked parts, taken from the part itself so totals stay true.
          const last = k === parts.length - 1;
          if (shape === 'bars' && !last && y0 - y1 > 3) y1 += 1;
          const x0 = xs[i]! - bw / 2;
          const s = series[p.si]!;
          const fill = shape === 'signed' ? (p.v < 0 ? 'var(--down)' : 'var(--up)') : s.color;
          out.push(
            <path
              key={`${s.id}${t}`}
              d={bar(x0, y0, bw, y1, shape !== 'bars' || last ? cap : 0)}
              fill={fill}
            />,
          );
        });
      });
      return out;
    }
    if (shape === 'stack') {
      const base = new Array<number>(n).fill(0);
      return data.values.map((v, si) => {
        const s = series[si]!;
        const lower = base.map((b, i) => `${xs[i]!.toFixed(1)},${y(b).toFixed(1)}`);
        v.forEach((x, i) => {
          base[i]! += x ?? 0;
        });
        const upper = base.map((b, i) => `${xs[i]!.toFixed(1)},${y(b).toFixed(1)}`);
        return (
          <g key={s.id}>
            <path d={`M${upper.join('L')}L${lower.reverse().join('L')}Z`} fill={s.color} fillOpacity={0.3} />
            <path
              d={`M${upper.join('L')}`}
              fill="none"
              stroke={s.color}
              strokeWidth={1.5}
              strokeLinejoin="round"
            />
          </g>
        );
      });
    }
    return data.values.map((v, si) => {
      const s = series[si]!;
      const d = line(xs, v, y, s.step);
      return (
        <g key={s.id}>
          {shape === 'area' && (
            <path
              d={`${d}V${plot.h}H${xs[v.findIndex((x) => x !== null)] ?? 0}Z`}
              fill={s.color}
              fillOpacity={0.1}
            />
          )}
          <path
            d={d}
            fill="none"
            stroke={s.color}
            strokeWidth={2}
            strokeDasharray={s.dash ? '6 5' : undefined}
            strokeLinejoin="round"
            strokeLinecap={s.dash ? 'butt' : 'round'}
          />
        </g>
      );
    });
  }, [plot, data, series, shape, n, barLike]);

  const onMove = (e: PointerEvent) => {
    if (!plot) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setHover(nearest(plot.xs, e.clientX - rect.left));
  };
  const onKey = (e: KeyboardEvent) => {
    const at = hover ?? n - 1;
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setHover(Math.max(0, Math.min(n - 1, next)));
  };

  const at = hover !== null && hover < n ? hover : null;
  const readout =
    at !== null
      ? series
          .map((s, i) => ({ s, v: data.values[i]![at] }))
          .filter((r): r is { s: Series; v: number } => r.v != null)
      : [];

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable plot has no element of its own.
    <div
      ref={box}
      role="group"
      aria-label={`${label}. Use the arrow keys to read values.`}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys move the crosshair.
      tabIndex={0}
      className="relative touch-pan-y select-none rounded-sm"
      style={{ height }}
      onPointerMove={onMove}
      onPointerDown={onMove}
      onPointerLeave={() => setHover(null)}
      onKeyDown={onKey}
      onBlur={() => setHover(null)}
    >
      {plot && (
        <svg width={width} height={height} className="block overflow-visible" aria-hidden="true">
          {plot.yTicks.map((t) => (
            <g key={t.at}>
              <line
                x1={0}
                x2={plot.w}
                y1={plot.y(t.at)}
                y2={plot.y(t.at)}
                stroke="var(--line)"
                strokeOpacity={t.at === 0 && plot.lo < 0 ? 1 : 0.65}
              />
              <text x={plot.w + 8} y={plot.y(t.at)} dy="0.32em" className="num fill-ink-3 text-2xs">
                {t.text}
              </text>
            </g>
          ))}
          {missing &&
            gapsIn(data).map(([a, b]) => {
              const left = plot.xs[a]! - plot.slot / 2;
              const wide = plot.xs[b]! + plot.slot / 2 - left;
              return (
                <g key={a}>
                  <rect
                    x={left}
                    width={wide}
                    height={plot.h}
                    className="fill-[color-mix(in_oklab,var(--s2)_60%,var(--base))]"
                  />
                  {wide > missing.length * 6 + 12 && (
                    <text
                      x={left + wide / 2}
                      y={plot.h / 2}
                      textAnchor="middle"
                      className="fill-ink-3 text-2xs"
                    >
                      {missing}
                    </text>
                  )}
                </g>
              );
            })}
          {plot.xTicks.map((t, i) => (
            <text
              key={t}
              x={Math.min(Math.max(plot.x(t), 20), plot.w - 20)}
              y={height - 6}
              textAnchor="middle"
              className="num fill-ink-3 text-2xs"
            >
              {plot.xLabels[i]}
            </text>
          ))}
          {marks}
          {references.map((r) => (
            <g key={r.label}>
              <line
                x1={0}
                x2={plot.w}
                y1={plot.y(r.value)}
                y2={plot.y(r.value)}
                stroke="var(--ink-2)"
                strokeWidth={1.5}
                strokeDasharray="4 4"
              />
              <text
                x={4}
                y={plot.y(r.value) + (r.below ? 13 : -5)}
                className="fill-ink-2 stroke-paper text-2xs [paint-order:stroke] [stroke-width:3px]"
              >
                {r.label}
              </text>
            </g>
          ))}
          {at !== null && (
            <g>
              <line x1={plot.xs[at]} x2={plot.xs[at]} y1={0} y2={plot.h} stroke="var(--ink-3)" />
              {/* The bob at the end of the line. */}
              <path d={`M${plot.xs[at]! - 3} ${plot.h - 1}h6v3l-3 5l-3-5z`} fill="var(--ink)" />
              {!barLike &&
                shape !== 'stack' &&
                readout.map(({ s, v }) => (
                  <circle
                    key={s.id}
                    cx={plot.xs[at]}
                    cy={plot.y(v)}
                    r={4}
                    fill={s.color}
                    stroke="var(--base)"
                    strokeWidth={2}
                  />
                ))}
            </g>
          )}
        </svg>
      )}
      {at !== null && plot && (
        <div
          className="pointer-events-none absolute top-1 z-10 min-w-32 rounded-md bg-s2/95 px-2.5 py-2 text-xs shadow-float"
          style={
            plot.xs[at]! > plot.w / 2 ? { right: width - plot.xs[at]! + 12 } : { left: plot.xs[at]! + 12 }
          }
        >
          <p className="mb-1 text-ink-3">
            {labels?.(data.times[at]!) ?? formatTime(data.times[at]!, styleFor(plot.span))}
          </p>
          {readout.length ? (
            <Readout
              rows={readout.map(({ s, v }) => ({ label: s.label, color: s.color, value: format(v) }))}
            />
          ) : (
            <p className="text-ink-2">{missing ?? 'No figures'}</p>
          )}
          {showTotal && readout.length > 1 && (
            <p className="num mt-1 flex justify-between gap-4 border-t pt-1 font-medium">
              <span>Total</span>
              <span>{format(readout.reduce((a, r) => a + r.v, 0))}</span>
            </p>
          )}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {at !== null &&
          plot &&
          `${formatTime(data.times[at]!, styleFor(plot.span))}: ${readout.map((r) => `${r.s.label} ${format(r.v)}`).join(', ') || (missing ?? 'no figures')}`}
      </span>
    </div>
  );
}

export function Readout({ rows }: { rows: readonly { label: string; color?: string; value: ReactNode }[] }) {
  return (
    <dl className="num grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
      {rows.map((r) => (
        <div key={r.label} className="contents">
          <dt className="flex items-center gap-1.5 whitespace-nowrap text-ink-2">
            {r.color && <span className="h-0.5 w-2.5 rounded-full" style={{ background: r.color }} />}
            {r.label}
          </dt>
          <dd className="text-right font-medium">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A line that breaks where data is missing instead of guessing across the gap. */
function line(
  xs: readonly number[],
  vs: readonly (number | null)[],
  y: (v: number) => number,
  step?: boolean,
): string {
  let d = '';
  let pen = false;
  for (let i = 0; i < xs.length; i++) {
    const v = vs[i];
    if (v == null) {
      // A single missing point is usually a timing difference between venues, so the line carries on.
      if (vs[i + 1] == null) pen = false;
      continue;
    }
    const px = xs[i]!.toFixed(1);
    const py = y(v).toFixed(1);
    d += !pen ? `M${px} ${py}` : step ? `H${px}V${py}` : `L${px} ${py}`;
    pen = true;
  }
  return d;
}

/** A bar from `y0` to `y1`, rounded only at the end that carries the value. */
function bar(x: number, y0: number, w: number, y1: number, radius: number): string {
  const r = Math.min(radius, Math.abs(y1 - y0), w / 2);
  const s = y1 < y0 ? 1 : -1;
  return `M${x.toFixed(2)} ${y0}V${y1 + s * r}q0 ${-s * r} ${r} ${-s * r}h${(w - 2 * r).toFixed(2)}q${r} 0 ${r} ${s * r}V${y0}z`;
}
