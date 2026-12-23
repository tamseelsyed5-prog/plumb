import { type PointerEvent, useMemo, useRef, useState } from 'react';
import { useSize } from '../lib/hooks.ts';
import { axisTimes, useUtc } from '../lib/time.ts';
import { labeled, linear, nearest, niceTicks, timeTicks } from './scale.ts';
import { Readout } from './time-chart.tsx';

const AXIS_H = 22;

/** One measured line over any other quantity, for curves that are not a history. */
export function XyChart({
  points,
  height,
  formatX,
  formatY,
  label,
  name,
  mark,
  dots,
  time,
}: {
  /** In ascending order of `x`. */
  points: readonly { x: number; y: number }[];
  height: number;
  formatX(v: number): string;
  formatY(v: number): string;
  /** What the chart shows, for people who cannot see it. */
  label: string;
  /** What `y` is. */
  name: string;
  /** A position on the x axis worth pointing out. */
  mark?: { x: number; label: string };
  /** Shows each point, when there are few and the line between them means little. */
  dots?: boolean;
  /** `x` is a date. */
  time?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { width } = useSize(box);
  const utc = useUtc();
  const [hover, setHover] = useState<number | null>(null);
  const v = useMemo(() => {
    if (!width || points.length < 2) return null;
    const ys = points.map((p) => p.y);
    const [lo0, hi0] = [Math.min(...ys), Math.max(...ys)];
    const pad = (hi0 - lo0 || Math.abs(hi0) || 1) * 0.12;
    const [lo, hi] = [lo0 - pad, hi0 + pad];
    const h = height - AXIS_H;
    const yTicks = labeled(niceTicks(lo, hi, Math.max(2, Math.round(h / 52))), formatY);
    const w = width - Math.min(76, 14 + Math.max(...yTicks.map((t) => t.text.length)) * 6.4);
    const [x0, x1] = [points[0]!.x, points.at(-1)!.x];
    const edge = dots ? 8 : 2;
    const x = linear(x0, x1, edge, w - edge);
    const y = linear(lo, hi, h, 10);
    const count = Math.max(2, Math.floor(w / 84));
    const xTicks = time ? timeTicks(x0, x1, count, utc) : niceTicks(x0, x1, count);
    return {
      w,
      h,
      x,
      y,
      yTicks,
      xTicks,
      xLabels: time ? axisTimes(xTicks, x1 - x0) : xTicks.map(formatX),
      xs: points.map((p) => x(p.x)),
    };
  }, [points, width, height, formatX, formatY, dots, time, utc]);
  const onMove = (e: PointerEvent) =>
    v && setHover(nearest(v.xs, e.clientX - e.currentTarget.getBoundingClientRect().left));
  const at = hover !== null ? points[hover] : undefined;
  return (
    <div
      ref={box}
      className="relative touch-pan-y"
      style={{ height }}
      onPointerMove={onMove}
      onPointerDown={onMove}
      onPointerLeave={() => setHover(null)}
    >
      {v && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${label}. From ${formatY(points[0]!.y)} at ${formatX(points[0]!.x)} to ${formatY(points.at(-1)!.y)} at ${formatX(points.at(-1)!.x)}.`}
          className="block overflow-visible"
        >
          {v.yTicks.map((t) => (
            <g key={t.at}>
              <line x1={0} x2={v.w} y1={v.y(t.at)} y2={v.y(t.at)} stroke="var(--line)" strokeOpacity={0.65} />
              <text x={v.w + 8} y={v.y(t.at)} dy="0.32em" className="num fill-ink-3 text-2xs">
                {t.text}
              </text>
            </g>
          ))}
          {v.xTicks.map((t, i) => (
            <text
              key={t}
              x={Math.min(Math.max(v.x(t), 18), v.w - 18)}
              y={height - 6}
              textAnchor="middle"
              className="num fill-ink-3 text-2xs"
            >
              {v.xLabels[i]}
            </text>
          ))}
          {mark && mark.x > points[0]!.x && mark.x < points.at(-1)!.x && (
            <g>
              <line
                x1={v.x(mark.x)}
                x2={v.x(mark.x)}
                y1={14}
                y2={v.h}
                stroke="var(--ink-2)"
                strokeWidth={1.5}
                strokeDasharray="4 4"
              />
              <text
                x={v.x(mark.x) + 5}
                y={12}
                className="num fill-ink-2 stroke-paper text-2xs [paint-order:stroke] [stroke-width:3px]"
              >
                {mark.label}
              </text>
            </g>
          )}
          <path
            d={`M${points.map((p, i) => `${v.xs[i]!.toFixed(1)} ${v.y(p.y).toFixed(1)}`).join('L')}`}
            fill="none"
            stroke="var(--depth-3)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {dots &&
            points.map((p, i) => (
              <circle
                key={p.x}
                cx={v.xs[i]}
                cy={v.y(p.y)}
                r={4}
                fill="var(--depth-3)"
                stroke="var(--base)"
                strokeWidth={2}
              />
            ))}
          {at && hover !== null && (
            <>
              <line x1={v.xs[hover]} x2={v.xs[hover]} y1={0} y2={v.h} stroke="var(--ink-3)" />
              <path d={`M${v.xs[hover]! - 3} ${v.h - 1}h6v3l-3 5l-3-5z`} fill="var(--ink)" />
              <circle
                cx={v.xs[hover]}
                cy={v.y(at.y)}
                r={4.5}
                fill="var(--depth-3)"
                stroke="var(--base)"
                strokeWidth={2}
              />
            </>
          )}
        </svg>
      )}
      {at && v && hover !== null && (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-md bg-s2/95 px-2.5 py-2 text-xs shadow-float"
          style={v.xs[hover]! > v.w / 2 ? { right: width - v.xs[hover]! + 12 } : { left: v.xs[hover]! + 12 }}
        >
          <p className="num mb-1 text-ink-3">{formatX(at.x)}</p>
          <Readout rows={[{ label: name, color: 'var(--depth-3)', value: formatY(at.y) }]} />
        </div>
      )}
    </div>
  );
}
