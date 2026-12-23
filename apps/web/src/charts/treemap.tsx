import { formatPercent } from '@plumb/core';
import { useMemo, useRef } from 'react';
import { Link } from 'react-router';
import { useSize } from '../lib/hooks.ts';
import { treemap } from './scale.ts';

export interface TreemapItem {
  id: string;
  label: string;
  /** Sets the area. */
  size: number;
  /** Sets the color, as a fraction. */
  change: number | null;
  /** What else there is to know, such as the full name and the size. Shown on hover and read out. */
  detail: string;
  to: string;
}

/** Neutral at zero, full color at ±`full`. */
export function heat(change: number | null, full = 0.08): string {
  if (change === null || !Number.isFinite(change)) return 'var(--s3)';
  // A square root lifts small moves off the neutral, where most of the market sits on most days.
  const k = Math.min(1, Math.abs(change) / full) ** 0.7;
  return `color-mix(in oklab, var(--tile-${change < 0 ? 'down' : 'up'}) ${Math.round(k * 100)}%, var(--s3))`;
}

/** Smaller tiles are hard to hit and would fill the tab order. They keep their color and their description. */
const TARGET = 24;

export function Treemap({
  items,
  height,
  label,
  full,
}: {
  items: readonly TreemapItem[];
  height: number;
  label: string;
  full?: number;
}) {
  const box = useRef<HTMLUListElement>(null);
  const { width } = useSize(box);
  const sorted = useMemo(() => [...items].sort((a, b) => b.size - a.size), [items]);
  const tiles = useMemo(
    () =>
      treemap(
        sorted.map((i) => i.size),
        width,
        height,
      ),
    [sorted, width, height],
  );
  return (
    <ul ref={box} className="relative overflow-hidden rounded-md" style={{ height }} aria-label={label}>
      {width > 0 &&
        sorted.map((it, i) => {
          const t = tiles[i]!;
          const w = t.w - 1.5;
          const h = t.h - 1.5;
          if (w < 3 || h < 3) return null;
          const font = Math.min(26, Math.max(10, Math.min(w / (it.label.length * 0.76), h / 2.7)));
          const named = w > it.label.length * 6.6 + 5 && h > 15;
          const valued = named && w > 42 && h > font * 1.2 + 17;
          const tile = {
            title: `${it.label} ${formatPercent(it.change)}, ${it.detail}`,
            className:
              'flex size-full flex-col items-center justify-center overflow-hidden rounded-[2px] text-ink leading-none outline-offset-[-3px] transition-[background-color,filter] duration-300 hoverable:hover:brightness-115',
            style: { background: heat(it.change, full) },
            children: (
              <>
                {named && (
                  <span className="font-semibold [font-stretch:92%]" style={{ fontSize: font }}>
                    {it.label}
                  </span>
                )}
                {valued && (
                  <span className="num mt-1" style={{ fontSize: Math.max(10.5, font * 0.58) }}>
                    {formatPercent(it.change)}
                  </span>
                )}
              </>
            ),
          };
          return (
            <li key={it.id} className="absolute" style={{ left: t.x, top: t.y, width: w, height: h }}>
              {w < TARGET || h < TARGET ? (
                <span {...tile} />
              ) : (
                <Link
                  to={it.to}
                  aria-label={`${it.label} ${formatPercent(it.change)}, ${it.detail}`}
                  {...tile}
                />
              )}
            </li>
          );
        })}
    </ul>
  );
}

/** What the colors mean. */
export function HeatLegend({ full = 0.08 }: { full?: number }) {
  const stops = [-1, -0.5, -0.2, 0, 0.2, 0.5, 1];
  const text = (v: number) => formatPercent(v, { digits: 0 });
  return (
    <div className="num flex items-center gap-1.5 text-2xs text-ink-3">
      {text(-full)}
      <span className="flex h-2 w-24 gap-px overflow-hidden rounded-[2px]" aria-hidden="true">
        {stops.map((s) => (
          <span key={s} className="flex-1" style={{ background: heat(s * full, full) }} />
        ))}
      </span>
      {text(full)}
    </div>
  );
}
