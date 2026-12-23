import { formatCompact, formatLevel, type StrikeRow } from '@plumb/core';
import { useMemo, useRef, useState } from 'react';
import { useSize } from '../lib/hooks.ts';
import { linear, niceTicks } from './scale.ts';
import { Readout } from './time-chart.tsx';

/** Open interest by strike: calls rise, puts fall, and two lines mark spot and max pain. */
export function StrikeChart({
  rows,
  spot,
  maxPain,
  height = 300,
}: {
  rows: readonly StrikeRow[];
  spot: number | null;
  maxPain: number | null;
  height?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { width } = useSize(box);
  const [hover, setHover] = useState<number | null>(null);
  const v = useMemo(() => {
    if (!width || !rows.length) return null;
    const max = Math.max(...rows.map((r) => Math.max(r.callOi, r.putOi)), 1e-9);
    const w = width - 48;
    const h = height - 22;
    const y = linear(-max * 1.05, max * 1.05, h, 18);
    const slot = w / rows.length;
    const bw = Math.min(24, Math.max(1.5, slot - 2));
    /** Strikes are unevenly spaced, so prices between two bars are placed proportionally. */
    const x = (price: number): number => {
      const i = rows.findIndex((r) => r.strike >= price);
      if (i < 0) return w;
      if (i === 0) return slot / 2;
      const a = rows[i - 1]!.strike;
      return (i - 0.5 + (price - a) / (rows[i]!.strike - a)) * slot;
    };
    return { w, h, y, slot, bw, x, ticks: niceTicks(-max, max, 4), every: Math.max(1, Math.ceil(58 / slot)) };
  }, [rows, width, height]);
  const row = hover !== null ? rows[hover] : undefined;
  const mark = (price: number | null, label: string, dash?: string, flip?: boolean) =>
    price !== null &&
    v && (
      <g>
        <line
          x1={v.x(price)}
          x2={v.x(price)}
          y1={12}
          y2={v.h}
          stroke="var(--ink-2)"
          strokeWidth={1.5}
          strokeDasharray={dash}
        />
        <text
          x={v.x(price) + (flip ? -5 : 5)}
          y={10}
          textAnchor={flip ? 'end' : 'start'}
          className="num fill-ink-2 text-2xs"
        >
          {label} {formatLevel(price)}
        </text>
      </g>
    );
  const painLeft = spot !== null && maxPain !== null && maxPain <= spot;
  return (
    <div
      ref={box}
      className="relative touch-pan-y"
      style={{ height }}
      onPointerMove={(e) =>
        v &&
        setHover(
          Math.max(
            0,
            Math.min(
              rows.length - 1,
              Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / v.slot),
            ),
          ),
        )
      }
      onPointerLeave={() => setHover(null)}
    >
      {v && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Open interest by strike. Calls above the line, puts below."
        >
          {v.ticks.map((t) => (
            <g key={t}>
              <line
                x1={0}
                x2={v.w}
                y1={v.y(t)}
                y2={v.y(t)}
                stroke="var(--line)"
                strokeOpacity={t ? 0.6 : 1}
              />
              <text x={v.w + 8} y={v.y(t)} dy="0.32em" className="num fill-ink-3 text-2xs">
                {formatCompact(Math.abs(t))}
              </text>
            </g>
          ))}
          {hover !== null && (
            <rect x={hover * v.slot} y={16} width={v.slot} height={v.h - 16} fill="var(--s2)" />
          )}
          {rows.map((r, i) => {
            const x0 = (i + 0.5) * v.slot - v.bw / 2;
            return (
              <g key={r.strike}>
                <rect
                  x={x0}
                  y={v.y(r.callOi)}
                  width={v.bw}
                  height={Math.max(0, v.y(0) - v.y(r.callOi) - 1)}
                  rx={Math.min(3, v.bw / 3)}
                  fill="var(--up)"
                />
                <rect
                  x={x0}
                  y={v.y(0) + 1}
                  width={v.bw}
                  height={Math.max(0, v.y(-r.putOi) - v.y(0) - 1)}
                  rx={Math.min(3, v.bw / 3)}
                  fill="var(--down)"
                />
                {i % v.every === Math.floor(v.every / 2) && (
                  <text
                    x={(i + 0.5) * v.slot}
                    y={height - 6}
                    textAnchor="middle"
                    className="num fill-ink-3 text-2xs"
                  >
                    {formatCompact(r.strike)}
                  </text>
                )}
              </g>
            );
          })}
          {mark(maxPain, 'Max pain', '4 4', painLeft)}
          {mark(spot, 'Price', undefined, !painLeft)}
        </svg>
      )}
      {row && v && hover !== null && (
        <div
          className="pointer-events-none absolute top-6 z-10 rounded-md bg-s2/95 px-2.5 py-2 text-xs shadow-float"
          style={
            hover * v.slot > v.w / 2
              ? { right: width - hover * v.slot + 10 }
              : { left: (hover + 1) * v.slot + 10 }
          }
        >
          <p className="num mb-1 text-ink-3">Strike {formatLevel(row.strike)}</p>
          <Readout
            rows={[
              { label: 'Calls', color: 'var(--up)', value: formatCompact(row.callOi) },
              { label: 'Puts', color: 'var(--down)', value: formatCompact(row.putOi) },
            ]}
          />
        </div>
      )}
    </div>
  );
}
