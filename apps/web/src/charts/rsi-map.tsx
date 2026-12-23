import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useSize } from '../lib/hooks.ts';
import { linear } from './scale.ts';

export interface RsiPoint {
  base: string;
  rank: number;
  value: number;
  /** Value one step earlier, to show where it is heading. */
  previous?: number | null;
}

interface Area {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

const H = 380;
const AXIS = 30;
const BANDS = [
  { from: 70, to: 100, label: 'Overbought', fill: 'var(--up-wash)' },
  { from: 60, to: 70, label: 'Strong' },
  { from: 40, to: 60, label: 'Neutral' },
  { from: 30, to: 40, label: 'Weak' },
  { from: 0, to: 30, label: 'Oversold', fill: 'var(--down-wash)' },
];

/** Every asset's RSI at once, largest on the left. */
export function RsiMap({ points, label }: { points: readonly RsiPoint[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const { width } = useSize(box);
  const [hover, setHover] = useState<string | null>(null);
  const navigate = useNavigate();
  const view = useMemo(() => {
    if (!width || !points.length) return null;
    const w = width - AXIS;
    let lo = 100;
    let hi = 0;
    for (const p of points) {
      lo = Math.min(lo, p.value);
      hi = Math.max(hi, p.value);
    }
    lo = Math.max(0, Math.min(20, Math.floor(lo / 5) * 5 - 3));
    hi = Math.min(100, Math.max(80, Math.ceil(hi / 5) * 5 + 3));
    const y = linear(lo, hi, H - 22, 6);
    // Evenly spaced by order rather than by rank, so the small caps do not pile up.
    const sorted = [...points].sort((a, b) => a.rank - b.rank);
    // The bands' names have a column of their own where there is room for it.
    const column = w > 640;
    const x = linear(0, sorted.length - 1, 14, w - (column ? 78 : 14));
    const dots = sorted.map((p, i) => ({ p, cx: x(i), cy: y(p.value), i, label: null as null | number }));
    const taken = dots.map((d) => ({ x0: d.cx - 4, x1: d.cx + 4, y0: d.cy - 4, y1: d.cy + 4 }));
    const free = (r: Area) => !taken.some((t) => t.x0 < r.x1 && t.x1 > r.x0 && t.y0 < r.y1 && t.y1 > r.y0);
    // On a phone only the outer bands are named, on the side where no dot is in the way.
    const bands = BANDS.map((b) => {
      const top = y(Math.min(b.to, hi));
      const size = 8 + b.label.length * 6;
      const [left, right] = [0, w - size].map((x0) => ({ x0, x1: x0 + size, y0: top + 2, y1: top + 16 }));
      const atLeft = !column && !free(right!) && free(left!);
      const named = column || !!b.fill;
      if (named) taken.push(atLeft ? left! : right!);
      return { ...b, top, bottom: y(Math.max(b.from, lo)), named, atLeft };
    });
    // Label the extremes and the largest first, and skip any name that would cover something.
    for (const d of [...dots].sort(
      (a, b) =>
        Math.abs(b.p.value - 50) + (b.i < 12 ? 40 : 0) - Math.abs(a.p.value - 50) - (a.i < 12 ? 40 : 0),
    )) {
      const half = d.p.base.length * 3.3 + 1;
      for (const dy of [-8, 15]) {
        const r = { x0: d.cx - half, x1: d.cx + half, y0: d.cy + dy - 8, y1: d.cy + dy + 1 };
        if (r.x0 < 0 || r.x1 > w || !free(r)) continue;
        taken.push(r);
        d.label = dy;
        break;
      }
    }
    return { w, y, dots, bands, lo };
  }, [points, width]);
  const active = view?.dots.find((d) => d.p.base === hover);

  return (
    <div ref={box} className="relative" style={{ height: H }}>
      {view && (
        <svg
          width={width}
          height={H}
          role="img"
          aria-label={label}
          className="block"
          onPointerLeave={() => setHover(null)}
        >
          {view.bands.map((b) => (
            <g key={b.label}>
              {b.fill && (
                <rect x={0} y={b.top} width={view.w} height={Math.max(0, b.bottom - b.top)} fill={b.fill} />
              )}
              <line x1={0} x2={view.w} y1={b.bottom} y2={b.bottom} stroke="var(--line)" />
              {b.named && (
                <text
                  x={b.atLeft ? 4 : view.w - 4}
                  y={b.top + 13}
                  textAnchor={b.atLeft ? 'start' : 'end'}
                  className="fill-ink-3 text-2xs"
                >
                  {b.label}
                </text>
              )}
              {b.from > view.lo && (
                <text x={view.w + 8} y={b.bottom} dy="0.32em" className="num fill-ink-3 text-2xs">
                  {b.from}
                </text>
              )}
            </g>
          ))}
          {view.dots.map(({ p, cx, cy, label: dy }) => {
            const tone = p.value >= 70 ? 'var(--up)' : p.value <= 30 ? 'var(--down)' : 'var(--ink-3)';
            const on = hover === p.base;
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: the same assets are links in the table view.
              <g
                key={p.base}
                className="cursor-pointer"
                onPointerEnter={() => setHover(p.base)}
                onClick={() => navigate(`/asset/${p.base}`)}
              >
                <circle cx={cx} cy={cy} r={12} fill="transparent" />
                {p.previous != null && on && (
                  <line
                    x1={cx}
                    x2={cx}
                    y1={view.y(p.previous)}
                    y2={cy}
                    stroke={tone}
                    strokeWidth={1.5}
                    strokeDasharray="2 2"
                  />
                )}
                <circle cx={cx} cy={cy} r={on ? 5 : 4} fill={tone} stroke="var(--base)" strokeWidth={1.5} />
                {dy !== null && (
                  <text x={cx} y={cy + dy} textAnchor="middle" className="narrow fill-ink-2 text-2xs">
                    {p.base}
                  </text>
                )}
              </g>
            );
          })}
          <text x={0} y={H - 5} className="fill-ink-3 text-2xs">
            Largest market cap
          </text>
          <text x={view.w} y={H - 5} textAnchor="end" className="fill-ink-3 text-2xs">
            Smallest
          </text>
        </svg>
      )}
      {active && (
        <div
          className="num pointer-events-none absolute z-10 rounded-md bg-s2/95 px-2.5 py-1.5 text-xs shadow-float"
          style={{
            top: Math.max(0, active.cy - 14),
            ...(active.cx > view!.w / 2 ? { right: width - active.cx + 14 } : { left: active.cx + 14 }),
          }}
        >
          <span className="font-semibold">{active.p.base}</span> {active.p.value.toFixed(1)}
        </div>
      )}
    </div>
  );
}
