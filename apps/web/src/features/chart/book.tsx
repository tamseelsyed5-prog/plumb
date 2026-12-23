import {
  type BookSnapshot,
  bookStats,
  formatCompact,
  formatPercent,
  formatPrice,
  groupingSteps,
  type Instrument,
} from '@plumb/core';
import { clsx } from 'clsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { feed } from '../../lib/feed.ts';
import { useMedia, useSize } from '../../lib/hooks.ts';
import { ticks } from '../../lib/ticks.ts';
import { Segmented, Select } from '../../ui/controls.tsx';
import { Loading } from '../../ui/feedback.tsx';
import { Hint } from '../../ui/overlay.tsx';
import { MarketPrice } from './market-price.tsx';
import { pickPrice, setDesk, useDesk } from './state.ts';

const DEPTH = 200;
const MIDDLE_H = 34;
const FOOT_H = 44;

/**
 * Bids and asks around the last price. Rows are created once and then written to directly, so ten updates a second
 * cost no React work.
 */
export function OrderBook({ market }: { market: Instrument }) {
  const perp = market.kind === 'perp';
  const merged = useDesk((s) => s.mergedBook) && perp;
  const usd = useDesk((s) => s.bookInUsd);
  const chosen = useDesk((s) => s.bookStep[market.base]);
  // The first price sets the scale of the grouping choices. Later moves are too small to matter.
  const [price, setPrice] = useState(() => ticks.get(market.base)?.price ?? null);
  useEffect(() => {
    const now = ticks.get(market.base)?.price;
    if (now) return setPrice(now);
    const off = ticks.watch(market.base, (t) => {
      setPrice(t.price);
      off();
    });
    return off;
  }, [market.base]);
  // Hyperliquid publishes twenty levels a side. Coarse steps would fold them into a row or two.
  const shallow = market.venue === 'hyperliquid' && !merged;
  const steps = useMemo(() => {
    const all = price ? groupingSteps(market.tickSize, price) : [];
    return shallow ? all.slice(0, 2) : all;
  }, [market.tickSize, price, shallow]);
  const step = chosen && steps.includes(chosen) ? chosen : (steps[shallow ? 0 : 1] ?? steps[0] ?? 0);

  const box = useRef<HTMLDivElement>(null);
  const { height } = useSize(box);
  const rowH = useMedia('(pointer: coarse)') ? 26 : 20;
  const fit = (foot: number) => Math.floor((height - MIDDLE_H - foot) / 2 / rowH);
  // In a short window, prices matter more than the summary below them.
  const summary = fit(FOOT_H) >= 3;
  const rows = height ? Math.max(1, Math.min(40, fit(summary ? FOOT_H : 0))) : 0;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-3 py-2">
        {perp && (
          <Segmented
            size="sm"
            label="Exchanges in the book"
            value={merged ? 'all' : 'one'}
            onChange={(v) => setDesk({ mergedBook: v === 'all' })}
            options={[
              { value: 'one', label: 'This exchange' },
              { value: 'all', label: 'All' },
            ]}
          />
        )}
        <Select
          compact
          aria-label="Group prices by"
          className="ml-auto"
          value={step}
          onChange={(e) =>
            setDesk({ bookStep: { ...useDesk.getState().bookStep, [market.base]: Number(e.target.value) } })
          }
        >
          {steps.map((s) => (
            <option key={s} value={s}>
              {formatPrice(s, { tick: s })}
            </option>
          ))}
        </Select>
      </div>
      <div className="num grid grid-cols-3 px-3 pb-1 text-2xs text-ink-3">
        <span>Price</span>
        <button
          type="button"
          className="hit text-right hoverable:hover:text-ink"
          onClick={() => setDesk({ bookInUsd: !usd })}
        >
          Size, {usd ? 'USD' : market.base}
        </button>
        <span className="text-right">Total</span>
      </div>
      <div ref={box} className="min-h-0 flex-1 overflow-hidden">
        {rows > 0 && step > 0 && (
          <Rows
            key={`${market.key}${merged}${step}${rows}`}
            market={market}
            merged={merged}
            step={step}
            rows={rows}
            rowH={rowH}
            usd={usd}
            summary={summary}
          />
        )}
      </div>
    </div>
  );
}

interface Cells {
  row: HTMLElement;
  price: HTMLElement;
  size: HTMLElement;
  total: HTMLElement;
  bar: HTMLElement;
  value: number;
}

function Rows({
  market,
  merged,
  step,
  rows,
  rowH,
  usd,
  summary,
}: {
  market: Instrument;
  merged: boolean;
  step: number;
  rows: number;
  rowH: number;
  usd: boolean;
  summary: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const spread = useRef<HTMLSpanElement>(null);
  const share = useRef<HTMLSpanElement>(null);
  const balance = useRef<HTMLSpanElement>(null);
  const [ready, setReady] = useState(false);
  const inUsd = useRef(usd);
  const latest = useRef<(() => void) | null>(null);
  useEffect(() => {
    inUsd.current = usd;
    latest.current?.();
  }, [usd]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const side = (name: string): Cells[] =>
      [...el.querySelectorAll<HTMLElement>(`[data-side="${name}"] [data-row]`)].map((row) => {
        const [bar, price, size, total] = row.children as unknown as [
          HTMLElement,
          HTMLElement,
          HTMLElement,
          HTMLElement,
        ];
        return { row, price, size, total, bar, value: 0 };
      });
    const asks = side('ask');
    const bids = side('bid');
    let book: BookSnapshot | null = null;
    let frame = 0;

    const write = (e: HTMLElement, text: string) => {
      if (e.textContent !== text) e.textContent = text;
    };
    const paintSide = (cells: Cells[], levels: BookSnapshot['bids'], max: number) => {
      let sum = 0;
      cells.forEach((c, i) => {
        const l = levels[i];
        c.value = l?.[0] ?? 0;
        if (!l) {
          c.row.style.visibility = 'hidden';
          return;
        }
        c.row.style.visibility = '';
        const amount = inUsd.current ? l[0] * l[1] : l[1];
        sum += amount;
        write(c.price, formatPrice(l[0], { tick: step }));
        write(c.size, formatCompact(amount));
        write(c.total, formatCompact(sum));
        c.bar.style.transform = `scaleX(${Math.min(1, sum / max)})`;
      });
    };
    const sumOf = (levels: BookSnapshot['bids']) =>
      levels.slice(0, rows).reduce((s, l) => s + (inUsd.current ? l[0] * l[1] : l[1]), 0);
    const paint = () => {
      frame = 0;
      if (!book) return;
      // Both sides share one scale, so their weight can be compared.
      const max = Math.max(sumOf(book.asks), sumOf(book.bids)) || 1;
      paintSide(asks, book.asks, max);
      paintSide(bids, book.bids, max);
      const s = bookStats(book);
      if (!s) return;
      if (spread.current)
        write(
          spread.current,
          `${s.spread < 0 ? 'Overlap' : 'Spread'} ${formatPrice(Math.abs(s.spread), { tick: Math.min(step, market.tickSize) })} (${Math.abs(s.spreadBps).toFixed(Math.abs(s.spreadBps) < 0.1 ? 2 : 1)} bps)`,
        );
      if (balance.current) balance.current.style.transform = `scaleX(${s.bidShare})`;
      if (share.current) {
        const reach = formatPercent(s.within, {
          sign: false,
          digits: s.within > 0.0095 ? 0 : s.within < 0.001 ? 2 : 1,
        });
        write(share.current, `${formatPercent(s.bidShare, { sign: false, digits: 0 })} bids within ${reach}`);
      }
    };
    latest.current = paint;
    const off = feed.subscribe(
      {
        type: 'book',
        base: market.base,
        kind: market.kind,
        venue: merged ? 'all' : market.venue,
        step,
        depth: DEPTH,
      },
      (b) => {
        if (!book) setReady(true);
        book = b;
        frame ||= requestAnimationFrame(paint);
      },
    );
    const onClick = (e: MouseEvent) => {
      const row = (e.target as HTMLElement).closest('[data-row]');
      const hit = row && [...asks, ...bids].find((c) => c.row === row);
      if (hit?.value) pickPrice(hit.value);
    };
    el.addEventListener('click', onClick);
    return () => {
      off();
      cancelAnimationFrame(frame);
      el.removeEventListener('click', onClick);
      latest.current = null;
    };
  }, [market, merged, step, rows]);

  const list = (name: 'ask' | 'bid') => (
    <div data-side={name} className={clsx('flex shrink-0', name === 'ask' ? 'flex-col-reverse' : 'flex-col')}>
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          data-row
          style={{ height: rowH, visibility: 'hidden' }}
          className="num relative grid shrink-0 cursor-pointer grid-cols-3 items-center px-3 text-sm hoverable:hover:bg-s2"
        >
          <span
            className={clsx(
              'absolute inset-y-px right-0 left-0 origin-right',
              name === 'ask' ? 'bg-down-wash' : 'bg-up-wash',
            )}
          />
          <span className={clsx('relative', name === 'ask' ? 'text-down' : 'text-up')} />
          <span className="relative text-right" />
          <span className="relative text-right text-ink-2" />
        </div>
      ))}
    </div>
  );

  return (
    <div className="relative flex h-full flex-col">
      {!ready && <Loading label="Waiting for the order book" className="absolute inset-0 z-1 bg-paper" />}
      {/* Screen readers get the summary line; reading forty changing rows aloud helps nobody. */}
      <div
        ref={root}
        aria-hidden="true"
        title="Click a price to use it in the order ticket"
        className="flex min-h-0 flex-1 flex-col"
      >
        {list('ask')}
        <div style={{ height: MIDDLE_H }} className="num flex shrink-0 items-center gap-2 border-y px-3">
          <span className="font-semibold">
            <MarketPrice market={market} />
          </span>
          <span ref={spread} className="ml-auto text-2xs text-ink-3" />
          {merged && (
            <Hint label="Overlapping books">
              Each exchange has its own price. In the merged book, the best bid on one can be above the best
              ask on another. That gap is shown as an overlap.
            </Hint>
          )}
        </div>
        {list('bid')}
      </div>
      <div
        style={summary ? { height: FOOT_H } : undefined}
        className={summary ? 'shrink-0 border-t px-3 pt-2' : 'sr-only'}
      >
        <span className="block h-1.5 overflow-hidden rounded-full bg-down">
          <span
            ref={balance}
            className="block h-full origin-left bg-up shadow-[2px_0_0_var(--base)]"
            style={{ transform: 'scaleX(.5)' }}
          />
        </span>
        <span ref={share} className="num mt-1 block text-2xs text-ink-2" />
      </div>
    </div>
  );
}
