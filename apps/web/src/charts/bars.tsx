import { formatPercent } from '@plumb/core';
import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Tip } from '../ui/overlay.tsx';

export interface BarItem {
  id: string;
  label: ReactNode;
  value: number;
  text: string;
  color?: string;
  to?: string;
}

/** Ranked amounts. The label and the figure sit beside the bar, so it needs no axis. */
export function BarList({ items, label }: { items: readonly BarItem[]; label: string }) {
  const max = Math.max(...items.map((i) => Math.abs(i.value)), 1e-12);
  return (
    <ul aria-label={label} className="num text-sm">
      {items.map((i) => {
        const row = (
          <>
            <span className="min-w-0 truncate">{i.label}</span>
            <span className="h-2.5" aria-hidden="true">
              <span
                className="block h-full min-w-0.5 rounded-r-[4px]"
                style={{
                  width: `${(Math.abs(i.value) / max) * 100}%`,
                  background: i.color ?? 'var(--depth-3)',
                }}
              />
            </span>
            <span className="text-right font-medium">{i.text}</span>
          </>
        );
        const cls =
          'grid h-8 grid-cols-[minmax(5rem,7rem)_1fr_4.5rem] items-center gap-3 border-b last:border-0';
        return (
          <li key={i.id}>
            {i.to ? (
              <Link to={i.to} className={clsx(cls, 'row-lit')}>
                {row}
              </Link>
            ) : (
              <span className={cls}>{row}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export interface Part {
  id: string;
  label: string;
  value: number;
  color: string;
  text?: string;
}

/** Shares of a whole, as one bar with the parts listed underneath. */
export function SplitBar({
  parts,
  label,
  list = true,
  height = 12,
}: {
  parts: readonly Part[];
  label: string;
  list?: boolean;
  height?: number;
}) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const share = (v: number) => (total > 0 ? v / total : 0);
  return (
    <div>
      <div
        className="flex gap-0.5 overflow-hidden rounded-[4px]"
        style={{ height }}
        role="img"
        aria-label={`${label}: ${parts.map((p) => `${p.label} ${formatPercent(share(p.value), { sign: false, digits: 0 })}`).join(', ')}`}
      >
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <Tip
              key={p.id}
              label={`${p.label} ${formatPercent(share(p.value), { sign: false, digits: 1 })}`}
              side="top"
            >
              <span className="min-w-0.5" style={{ flexGrow: share(p.value) * 1000, background: p.color }} />
            </Tip>
          ))}
      </div>
      {list && (
        <ul className="num mt-2 grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-5 text-sm">
          {parts.map((p) => (
            <li key={p.id} className="flex items-center gap-1.5 border-b py-1.5">
              <span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: p.color }} />
              <span className="min-w-0 truncate text-ink-2">{p.label}</span>
              <span className="ml-auto font-medium">
                {p.text ?? formatPercent(share(p.value), { sign: false, digits: 1 })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Two opposing shares, meeting at a gap. */
export function Balance({ up, upLabel, downLabel }: { up: number; upLabel: string; downLabel: string }) {
  const pct = (v: number) => formatPercent(v, { sign: false, digits: 1 });
  return (
    <div className="num">
      <div className="mb-1 flex justify-between text-sm">
        <span>
          <span className="font-medium">{pct(up)}</span> <span className="text-ink-2">{upLabel}</span>
        </span>
        <span>
          <span className="text-ink-2">{downLabel}</span> <span className="font-medium">{pct(1 - up)}</span>
        </span>
      </div>
      <div className="flex h-2 gap-0.5" aria-hidden="true">
        <span className="rounded-l-[4px] bg-up" style={{ width: `${up * 100}%` }} />
        <span className="flex-1 rounded-r-[4px] bg-down" />
      </div>
    </div>
  );
}

/** A reading between 0 and 100, shown by a bob hanging over a ruled scale. */
export function PlumbScale({
  value,
  bands,
  active,
  label,
}: {
  value: number;
  /** Upper end and name of each band, in order. */
  bands: readonly { to: number; label: string }[];
  /** Name of the band the reading belongs to. */
  active: string;
  label: string;
}) {
  const x = Math.max(0, Math.min(100, value));
  return (
    <div
      role="img"
      aria-label={`${label}: ${Math.round(value)} out of 100, ${active}`}
      className="relative pt-9"
    >
      <span
        className="absolute top-0 h-8 w-3 -translate-x-1/2 transition-[left] duration-500 ease-settle"
        style={{ left: `${x}%` }}
      >
        <svg width="12" height="34" viewBox="0 0 12 34" aria-hidden="true">
          <path d="M6 0v16" stroke="var(--ink)" strokeWidth="1.25" />
          <path d="M1.500 15h9v8L6 33 1.500 23z" fill="var(--ink)" />
        </svg>
      </span>
      <div className="flex h-2 gap-0.5">
        {bands.map((b, i) => (
          <span
            key={b.label}
            className={clsx(
              'first:rounded-l-[3px] last:rounded-r-[3px]',
              b.label === active ? 'bg-ink-2' : 'bg-s3',
            )}
            style={{ width: `${b.to - (bands[i - 1]?.to ?? 0)}%` }}
          />
        ))}
      </div>
      <div className="mt-1.5 flex text-2xs text-ink-3">
        {bands.map((b, i) => (
          <span
            key={b.label}
            className={clsx(
              'narrow flex justify-center whitespace-nowrap',
              b.label === active && 'text-ink-2',
            )}
            style={{ width: `${b.to - (bands[i - 1]?.to ?? 0)}%` }}
          >
            {b.label}
          </span>
        ))}
      </div>
    </div>
  );
}
