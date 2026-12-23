import {
  type Bar,
  formatLevel,
  formatPrice,
  formatUsd,
  type LiquidationMapRow,
  liquidationMap,
} from '@plumb/core';
import { useMemo, useRef, useState } from 'react';
import { useSize } from '../lib/hooks.ts';
import { Legend, type TableTwin } from './frame.tsx';
import { linear, niceTicks } from './scale.ts';
import { Readout } from './time-chart.tsx';

/** Five model tiers shown as three: more steps of one hue than that stop being readable. */
const GROUPS = [
  { label: 'Up to 10×', color: 'var(--tier-1)', max: 10 },
  { label: '25×', color: 'var(--tier-2)', max: 25 },
  { label: '50× and 100×', color: 'var(--tier-3)', max: Number.POSITIVE_INFINITY },
];

export function useLiquidationMap(
  bars: readonly Bar[] | undefined,
  openInterest: readonly (number | null)[] | null,
) {
  return useMemo(() => {
    const map = bars && liquidationMap(bars, openInterest, { rows: 110, padding: 0.08 });
    if (!map) return null;
    const rows = map.rows.map((r) => ({
      ...r,
      groups: GROUPS.map((g, gi) =>
        r.byTier.reduce((s, v, ti) => {
          const lev = map.tiers[ti]!.leverage;
          return lev <= g.max && lev > (GROUPS[gi - 1]?.max ?? 0) ? s + v : s;
        }, 0),
      ),
    }));
    const side = (s: LiquidationMapRow['side']) =>
      rows.filter((r) => r.side === s).reduce((a, r) => a + r.total, 0);
    return {
      price: map.price,
      rows,
      step: rows[1] ? rows[1].price - rows[0]!.price : 1,
      long: side('long'),
      short: side('short'),
    };
  }, [bars, openInterest]);
}
type MapData = NonNullable<ReturnType<typeof useLiquidationMap>>;

export const mapTable = (m: MapData) => (): TableTwin => ({
  head: ['Price', 'Side', ...GROUPS.map((g) => g.label), 'Total'],
  rows: m.rows.map((r) => [r.price, r.side === 'long' ? 'Longs' : 'Shorts', ...r.groups, r.total]),
  show: (v, c) => (c === 0 ? formatPrice(Number(v)) : c === 1 ? String(v) : formatUsd(Number(v))),
});

/** Levels still standing now, by price. Longs sit below the current price and shorts above it. */
export function LiquidationMap({ map, height = 260 }: { map: MapData; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const { width } = useSize(box);
  const [hover, setHover] = useState<number | null>(null);
  const v = useMemo(() => {
    if (!width || !map.rows.length) return null;
    const w = width - 52;
    const h = height - 22;
    const lo = map.rows[0]!.price - map.step / 2;
    const hi = map.rows[map.rows.length - 1]!.price + map.step / 2;
    const max = Math.max(...map.rows.map((r) => r.total));
    const x = linear(lo, hi, 0, w);
    const slot = x(lo + map.step);
    return {
      w,
      h,
      x,
      y: linear(0, max, h, 30),
      max,
      bw: Math.max(1, slot - (slot > 5 ? 2 : 0.6)),
      xTicks: niceTicks(lo, hi, Math.floor(w / 80)),
      yTicks: niceTicks(0, max, 4),
    };
  }, [map, width, height]);
  const row = hover !== null ? map.rows[hover] : undefined;
  return (
    <div>
      <Legend items={GROUPS} className="mb-2" />
      <div
        ref={box}
        className="relative touch-pan-y"
        style={{ height }}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          if (!v) return;
          const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
          let best = 0;
          map.rows.forEach((r, i) => {
            if (Math.abs(v.x(r.price) - px) < Math.abs(v.x(map.rows[best]!.price) - px)) best = i;
          });
          setHover(best);
        }}
      >
        {v && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`Estimated liquidations by price. ${formatUsd(map.long)} of longs below ${formatPrice(map.price)} and ${formatUsd(map.short)} of shorts above.`}
          >
            {v.yTicks.map((t) => (
              <g key={t}>
                <line
                  x1={0}
                  x2={v.w}
                  y1={v.y(t)}
                  y2={v.y(t)}
                  stroke="var(--line)"
                  strokeOpacity={t ? 0.65 : 1}
                />
                <text x={v.w + 8} y={v.y(t)} dy="0.32em" className="num fill-ink-3 text-2xs">
                  {formatUsd(t)}
                </text>
              </g>
            ))}
            {v.xTicks.map((t) => (
              <text
                key={t}
                x={Math.max(18, Math.min(v.w - 18, v.x(t)))}
                y={height - 6}
                textAnchor="middle"
                className="num fill-ink-3 text-2xs"
              >
                {formatLevel(t)}
              </text>
            ))}
            {map.rows.map((r, i) => {
              let sum = 0;
              return (
                <g key={r.price} opacity={hover === null || hover === i ? 1 : 0.55}>
                  {r.groups.map((g, gi) => {
                    if (g <= 0) return null;
                    const top = v.y(sum + g);
                    const h = v.y(sum) - top;
                    sum += g;
                    return (
                      <rect
                        key={GROUPS[gi]!.label}
                        x={v.x(r.price) - v.bw / 2}
                        y={top}
                        width={v.bw}
                        height={Math.max(0, h - (h > 4 ? 1 : 0))}
                        fill={GROUPS[gi]!.color}
                      />
                    );
                  })}
                </g>
              );
            })}
            <line
              x1={v.x(map.price)}
              x2={v.x(map.price)}
              y1={0}
              y2={v.h}
              stroke="var(--ink)"
              strokeWidth={1.5}
            />
            <text x={v.x(map.price) - 6} y={11} textAnchor="end" className="num fill-ink-2 text-xs">
              Longs {formatUsd(map.long)}
            </text>
            <text x={v.x(map.price) + 6} y={11} className="num fill-ink-2 text-xs">
              Shorts {formatUsd(map.short)}
            </text>
          </svg>
        )}
        {row && v && (
          <div
            className="pointer-events-none absolute top-5 z-10 rounded-md bg-s2/95 px-2.5 py-2 text-xs shadow-float"
            style={
              v.x(row.price) > v.w / 2
                ? { right: width - v.x(row.price) + 12 }
                : { left: v.x(row.price) + 12 }
            }
          >
            <p className="num mb-1 text-ink-3">
              {row.side === 'long' ? 'Longs' : 'Shorts'} at {formatPrice(row.price)}
            </p>
            <Readout
              rows={[
                ...GROUPS.map((g, i) => ({
                  label: g.label,
                  color: g.color,
                  value: formatUsd(row.groups[i]),
                })),
                { label: 'Total', value: formatUsd(row.total) },
              ]}
            />
          </div>
        )}
      </div>
    </div>
  );
}
