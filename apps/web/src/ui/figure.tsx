import { type AssetTick, formatPercent, formatPrice } from '@plumb/core';
import { clsx } from 'clsx';
import { type ReactNode, useEffect, useRef } from 'react';
import { useSettings } from '../lib/settings.ts';
import { ticks } from '../lib/ticks.ts';

// Marks are cleared together on the next frame; the CSS transition then fades the tint out.
const marked = new Set<HTMLElement>();
const markedAt = new WeakMap<HTMLElement, number>();
/** Busy markets change many times a second. Without a pause the tint would never fade and would mean nothing. */
const PAUSE_MS = 1_600;

export function markMove(el: HTMLElement, up: boolean): void {
  if (!useSettings.getState().flash) return;
  const now = performance.now();
  if (now - (markedAt.get(el) ?? Number.NEGATIVE_INFINITY) < PAUSE_MS) return;
  markedAt.set(el, now);
  el.dataset.move = up ? 'up' : 'down';
  marked.add(el);
  if (marked.size === 1) requestAnimationFrame(() => requestAnimationFrame(unmark));
}

function unmark(): void {
  for (const m of marked) delete m.dataset.move;
  marked.clear();
}

function useFigure(
  base: string,
  write: (el: HTMLElement, t: AssetTick, prev: AssetTick | undefined) => void,
) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const now = ticks.get(base);
    if (now) write(el, now, undefined);
    return ticks.watch(base, (t, prev) => write(el, t, prev));
  }, [base, write]);
  return ref;
}

const writePrice = (el: HTMLElement, t: AssetTick, prev: AssetTick | undefined): void => {
  const text = formatPrice(t.price);
  if (el.textContent === text) return;
  el.textContent = text;
  if (prev && prev.price !== t.price) markMove(el, t.price > prev.price);
};

/** A price that updates itself. It writes to the page directly, so hundreds can tick without a React render. */
export function LivePrice({
  base,
  fallback,
  className,
}: {
  base: string;
  fallback?: number;
  className?: string;
}) {
  const ref = useFigure(base, writePrice);
  return (
    <span ref={ref} className={clsx('tick', className)} translate="no">
      {formatPrice(ticks.get(base)?.price ?? fallback)}
    </span>
  );
}

const tone = (v: number | null | undefined): string =>
  v == null || !Number.isFinite(v) || Math.abs(v) < 0.00005 ? 'flat' : v > 0 ? 'up' : 'down';
const TONE: Record<string, string> = { up: 'text-up', down: 'text-down', flat: 'text-ink-2' };

const writeChange = (el: HTMLElement, t: AssetTick): void => {
  const text = formatPercent(t.change24h);
  if (el.textContent === text) return;
  el.textContent = text;
  const next = tone(t.change24h);
  for (const k of ['up', 'down', 'flat']) el.classList.toggle(TONE[k]!, k === next);
};

export function LiveChange({
  base,
  fallback,
  className,
}: {
  base: string;
  fallback?: number | null;
  className?: string;
}) {
  const ref = useFigure(base, writeChange);
  const v = ticks.get(base)?.change24h ?? fallback;
  return (
    <span ref={ref} className={clsx(TONE[tone(v)], className)} translate="no">
      {formatPercent(v)}
    </span>
  );
}

/** A signed figure. The sign is always written, so color is never the only cue. */
export function Signed({
  value,
  format = formatPercent,
  className,
}: {
  value: number | null | undefined;
  format?(v: number | null | undefined): string;
  className?: string;
}) {
  const text = format(value);
  // A change that rounds to nothing has no direction worth coloring.
  return <span className={clsx(TONE[/[1-9]/.test(text) ? tone(value) : 'flat'], className)}>{text}</span>;
}

/** Label over figure. Rows of these are divided by space and hairlines, never boxed. */
export function Stat({
  label,
  value,
  note,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx('min-w-0', className)}>
      <dt className="truncate text-ink-3 text-xs">{label}</dt>
      <dd className="num mt-0.5 truncate font-medium">{value}</dd>
      {note && <dd className="num truncate text-ink-3 text-xs">{note}</dd>}
    </div>
  );
}
