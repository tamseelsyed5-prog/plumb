import { type Bar, formatLevel, formatPrice, formatUsd, liquidationField } from '@plumb/core';
import { type PointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useSize } from '../lib/hooks.ts';
import { useThemeKey } from '../lib/settings.ts';
import { axisTimes, formatTime, useUtc } from '../lib/time.ts';
import { depthLut, RAMP_CSS } from './ramp.ts';
import { linear, niceTicks, timeTicks } from './scale.ts';

const AXIS_W = 62;
const AXIS_H = 22;
/** Ordinary levels are everywhere, so the smaller part is left blank and only real build-ups are drawn. */
const LEFT_OUT = 0.6;

/** What the color scale covers. A few extreme cells must not push everything else into the dark. */
function scaleOf(values: Float32Array): { low: number; high: number } {
  const sorted = values.filter((v) => v > 0).sort();
  const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0;
  const low = at(LEFT_OUT);
  return { low, high: Math.max(at(0.997), low * 1.001) };
}

/** Where estimated liquidations have built up, by price and time, with price drawn over them. */
export function LiquidationHeatmap({
  bars,
  openInterest,
  height = 420,
  label,
}: {
  bars: readonly Bar[];
  /** USD, aligned to `bars`. */
  openInterest: readonly (number | null)[] | null;
  height?: number;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width } = useSize(box);
  const utc = useUtc();
  const theme = useThemeKey();
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const rows = 180;
  const field = useMemo(
    () => liquidationField(bars, openInterest, { rows, padding: 0.05 }),
    [bars, openInterest],
  );
  const scale = useMemo(() => (field ? scaleOf(field.values) : null), [field]);

  const view = useMemo(() => {
    if (!field || !width || bars.length < 2) return null;
    const w = width - AXIS_W;
    const h = height - AXIS_H;
    const lo = field.priceMin;
    const hi = lo + field.rowStep * field.rows;
    const y = linear(lo, hi, h, 0);
    const slot = w / bars.length;
    const t0 = bars[0]!.time;
    const t1 = bars[bars.length - 1]!.time;
    const xTicks = timeTicks(t0, t1, Math.max(2, Math.floor(w / 90)), utc);
    return {
      w,
      h,
      lo,
      hi,
      y,
      slot,
      t0,
      t1,
      x: linear(t0, t1, slot / 2, w - slot / 2),
      yTicks: niceTicks(lo, hi, Math.round(h / 56)),
      xTicks,
      xLabels: axisTimes(xTicks, t1 - t0),
    };
  }, [field, bars, width, height, utc]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `theme` changes the colors read inside.
  const image = useMemo(() => {
    if (!field || !scale) return null;
    const cols = field.times.length;
    const off = document.createElement('canvas');
    off.width = cols;
    off.height = field.rows;
    const ctx = off.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(cols, field.rows);
    const px = new Uint32Array(img.data.buffer);
    const lut = depthLut();
    for (let c = 0; c < cols; c++)
      for (let r = 0; r < field.rows; r++) {
        const k = (field.values[c * field.rows + r]! - scale.low) / (scale.high - scale.low);
        px[(field.rows - 1 - r) * cols + c] = lut[k <= 0 ? 0 : 1 + Math.round(Math.min(1, k) ** 0.8 * 254)]!;
      }
    ctx.putImageData(img, 0, 0);
    return off;
  }, [field, scale, theme]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `theme` changes the colors read inside.
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx || !view || !image) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    el.width = Math.round(view.w * dpr);
    el.height = Math.round(view.h * dpr);
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, 0, view.w, view.h);
    const css = getComputedStyle(document.documentElement);
    const [ink, base] = [css.getPropertyValue('--ink'), css.getPropertyValue('--base')];
    // Price as a range bar per candle with a line through the closes, ringed so it reads on any color below.
    const path = new Path2D();
    bars.forEach((b, i) => {
      const x = (i + 0.5) * view.slot;
      if (i) path.lineTo(x, view.y(b.close));
      else path.moveTo(x, view.y(b.close));
    });
    ctx.lineJoin = 'round';
    ctx.strokeStyle = base;
    ctx.lineWidth = 4;
    ctx.stroke(path);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.stroke(path);
  }, [view, image, bars, theme]);

  if (!field || !scale) return null;
  const onMove = (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover({ x: e.clientX - r.left, y: e.clientY - r.top });
  };
  const at =
    view && hover && hover.x < view.w && hover.y < view.h
      ? {
          col: Math.max(0, Math.min(bars.length - 1, Math.floor(hover.x / view.slot))),
          row: Math.max(0, Math.min(field.rows - 1, Math.floor((1 - hover.y / view.h) * field.rows))),
        }
      : null;
  const bar = at && bars[at.col]!;
  const price = at && field.priceMin + (at.row + 0.5) * field.rowStep;
  const last = bars[bars.length - 1]!;
  return (
    <div>
      <div
        ref={box}
        className="relative touch-pan-y"
        style={{ height }}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <canvas
          ref={canvas}
          role="img"
          aria-label={label}
          className="absolute top-0 left-0"
          style={{ width: view?.w ?? 0, height: view?.h ?? 0 }}
        />
        {view && (
          <svg width={width} height={height} className="absolute inset-0" aria-hidden="true">
            {view.yTicks
              .filter((t) => Math.abs(view.y(t) - view.y(last.close)) > 13)
              .map((t) => (
                <text key={t} x={view.w + 8} y={view.y(t)} dy="0.32em" className="num fill-ink-3 text-2xs">
                  {formatLevel(t)}
                </text>
              ))}
            {view.xTicks.map((t, i) => (
              <text
                key={t}
                x={Math.max(16, Math.min(view.w - 16, view.x(t)))}
                y={height - 6}
                textAnchor="middle"
                className="num fill-ink-3 text-2xs"
              >
                {view.xLabels[i]}
              </text>
            ))}
            <rect
              x={view.w + 2}
              y={view.y(last.close) - 8}
              width={AXIS_W - 2}
              height={16}
              rx={3}
              fill="var(--ink)"
            />
            <text
              x={view.w + 8}
              y={view.y(last.close)}
              dy="0.32em"
              className="num fill-paper font-medium text-2xs"
            >
              {formatPrice(last.close)}
            </text>
            {at && hover && (
              <g stroke="var(--ink-2)">
                <line x1={(at.col + 0.5) * view.slot} x2={(at.col + 0.5) * view.slot} y1={0} y2={view.h} />
                <line x1={0} x2={view.w} y1={hover.y} y2={hover.y} />
              </g>
            )}
          </svg>
        )}
        {at && view && hover && bar && price && (
          <div
            className="num pointer-events-none absolute z-10 whitespace-nowrap rounded-md bg-s2/95 px-2.5 py-2 text-xs shadow-float"
            style={{
              top: Math.min(view.h - 70, Math.max(4, hover.y + 12)),
              ...(hover.x > view.w / 2 ? { right: width - hover.x + 12 } : { left: hover.x + 12 }),
            }}
          >
            <p className="text-ink-3">{formatTime(bar.time, 'full')}</p>
            <p className="mt-0.5 font-medium">
              {formatUsd(field.values[at.col * field.rows + at.row])} near {formatPrice(price)}
            </p>
            <p className="text-ink-2">
              {price < bar.close ? 'Longs' : 'Shorts'} would be liquidated. Price was {formatPrice(bar.close)}
            </p>
          </div>
        )}
      </div>
      <div className="num mt-2 flex items-center gap-2 text-2xs text-ink-3">
        {formatUsd(scale.low)}
        <span className="h-2 w-40 rounded-[2px] border" style={{ background: RAMP_CSS }} aria-hidden="true" />
        {formatUsd(scale.high)}
        <span className="ml-1">estimated size at each price. Smaller levels are left blank.</span>
      </div>
    </div>
  );
}
