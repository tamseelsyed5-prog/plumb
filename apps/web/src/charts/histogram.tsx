import type { Bin } from '@plumb/core';
import { type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { useSize } from '../lib/hooks.ts';
import type { TableTwin } from './frame.tsx';
import { linear, niceTicks } from './scale.ts';

const AXIS_W = 34;
const AXIS_H = 22;

/** Names a bin in words. The outermost ones have no far edge. */
export function binName(bins: readonly Bin[], i: number, format: (v: number) => string): string {
  const b = bins[i]!;
  if (i === 0) return `below ${format(b.to)}`;
  if (i === bins.length - 1) return `${format(b.from)} or more`;
  return `${format(b.from)} to ${format(b.to)}`;
}

export const binTable =
  (bins: readonly Bin[], format: (v: number) => string, head: [string, string]) => (): TableTwin => ({
    head,
    rows: bins.map((b, i) => [binName(bins, i, format), b.count]),
  });

/** How many things fell into each range of a signed measure. Falls are on the left and rises on the right. */
export function Histogram({
  bins,
  height = 220,
  format,
  label,
  noun,
}: {
  bins: readonly Bin[];
  height?: number;
  format(v: number): string;
  label: string;
  /** What is being counted, such as "assets". */
  noun: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { width } = useSize(box);
  const [hover, setHover] = useState<number | null>(null);
  const n = bins.length;
  const plot = useMemo(() => {
    if (!width || !n) return null;
    const w = width - AXIS_W;
    const h = height - AXIS_H;
    const max = Math.max(...bins.map((b) => b.count), 4);
    const slot = w / n;
    // Every nth edge gets a label, counted from zero so that zero always has one.
    const every = Math.max(1, Math.ceil(52 / slot));
    const edges = bins
      .slice(1)
      .map((b, i) => ({ at: i + 1, value: b.from }))
      .filter((e) => (e.at - n / 2) % every === 0);
    return { w, h, slot, edges, y: linear(0, max * 1.04, h, 8), ticks: niceTicks(0, max, 4) };
  }, [bins, n, width, height]);

  const onKey = (e: KeyboardEvent) => {
    const at = hover ?? Math.floor(n / 2);
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setHover(Math.max(0, Math.min(n - 1, next)));
  };
  const active = hover === null ? null : bins[hover];
  const said = active && `${active.count} ${noun} ${binName(bins, hover!, format)}`;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable plot has no element of its own.
    <div
      ref={box}
      role="group"
      aria-label={`${label}. Use the arrow keys to read values.`}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys move the selection.
      tabIndex={0}
      className="relative touch-pan-y select-none rounded-sm"
      style={{ height }}
      onKeyDown={onKey}
      onPointerLeave={() => setHover(null)}
      onBlur={() => setHover(null)}
      onPointerMove={(e) => {
        if (!plot) return;
        const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / plot.slot);
        setHover(i >= 0 && i < n ? i : null);
      }}
    >
      {plot && (
        <svg width={width} height={height} className="block" aria-hidden="true">
          {plot.ticks.map((t) => (
            <g key={t}>
              <line x1={0} x2={plot.w} y1={plot.y(t)} y2={plot.y(t)} stroke="var(--line)" />
              <text x={plot.w + 8} y={plot.y(t)} dy="0.32em" className="num fill-ink-3 text-2xs">
                {t}
              </text>
            </g>
          ))}
          {bins.map((b, i) => {
            const top = plot.y(b.count);
            const r = Math.min(4, plot.h - top);
            const x = i * plot.slot + 1;
            const w = plot.slot - 2;
            return (
              b.count > 0 && (
                <path
                  key={b.from}
                  d={`M${x} ${plot.h}V${top + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${plot.h}z`}
                  fill={b.from >= 0 ? 'var(--up)' : 'var(--down)'}
                  opacity={hover === null || hover === i ? 1 : 0.45}
                />
              )
            );
          })}
          {plot.edges.map((e) => (
            <text
              key={e.at}
              x={e.at * plot.slot}
              y={height - 6}
              textAnchor="middle"
              className="num fill-ink-3 text-2xs"
            >
              {format(e.value)}
            </text>
          ))}
        </svg>
      )}
      {said && plot && (
        <div
          className="num pointer-events-none absolute top-1 z-10 whitespace-nowrap rounded-md bg-s2/95 px-2.5 py-1.5 text-xs shadow-float"
          style={
            hover! >= n / 2
              ? { right: width - hover! * plot.slot + 6 }
              : { left: (hover! + 1) * plot.slot + 6 }
          }
        >
          {said}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </div>
  );
}
