import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { clsx } from 'clsx';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Tip } from './overlay.tsx';

export interface Column<R> {
  id: string;
  header: ReactNode;
  /** Explains the figure on hover. */
  help?: string;
  /** A CSS grid track, e.g. `minmax(90px, 1fr)`. */
  width: string;
  align?: 'left' | 'right';
  sortable?: boolean;
  /** Which direction the first click sorts. Figures read best from the largest down. */
  firstSort?: 'asc' | 'desc';
  className?: string;
  cell(row: R, index: number): ReactNode;
}
export interface Sort {
  id: string;
  dir: 'asc' | 'desc';
}

/** A header cell that sorts. */
function Head<R>({ c, sort, onSort }: { c: Column<R>; sort?: Sort; onSort?(s: Sort): void }) {
  const active = sort?.id === c.id;
  const inner = (
    <span
      className={clsx(
        'inline-flex items-center gap-1 whitespace-nowrap',
        c.align !== 'left' && 'flex-row-reverse',
      )}
    >
      {c.header}
      {active && (sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </span>
  );
  if (!c.sortable || !onSort) return c.help ? <Tip label={c.help}>{<span>{inner}</span>}</Tip> : inner;
  const first = c.firstSort ?? 'desc';
  const button = (
    <button
      type="button"
      className={clsx(
        '-mx-1 rounded-sm px-1 py-1 hoverable:hover:text-ink',
        active && 'font-semibold text-ink',
      )}
      onClick={() => onSort({ id: c.id, dir: active ? (sort.dir === 'asc' ? 'desc' : 'asc') : first })}
    >
      {inner}
    </button>
  );
  return c.help ? <Tip label={c.help}>{button}</Tip> : button;
}

/**
 * A table that stays fast with thousands of rows: only those near the viewport exist. The page itself scrolls,
 * the header sticks below the app bar, and when columns do not fit the body scrolls sideways under a fixed first
 * column.
 */
export function DataTable<R>({
  label,
  rows,
  columns,
  rowKey,
  rowHeight = 40,
  sort,
  onSort,
  minWidth,
  virtual = rows.length > 60,
  stickyTop = 'var(--bar)',
  onPointerInside,
  onRowClick,
}: {
  label: string;
  rows: readonly R[];
  columns: readonly Column<R>[];
  rowKey(r: R): string;
  rowHeight?: number;
  sort?: Sort;
  onSort?(s: Sort): void;
  /** Narrower than this, the table scrolls sideways. */
  minWidth?: number;
  virtual?: boolean;
  stickyTop?: string;
  onPointerInside?(inside: boolean): void;
  /** A larger target for the link that the row already contains. */
  onRowClick?(r: R): void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const measure = () => setMargin(el.getBoundingClientRect().top + window.scrollY);
    measure();
    // Anything above the table can change height while the page loads.
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    return () => ro.disconnect();
  }, []);
  const v = useWindowVirtualizer({
    count: rows.length,
    estimateSize: () => rowHeight,
    overscan: 12,
    scrollMargin: margin,
    enabled: virtual,
    getItemKey: (i) => rowKey(rows[i]!),
  });
  useLayoutEffect(() => {
    void rowHeight;
    v.measure();
  }, [rowHeight, v]);

  const grid: CSSProperties = { gridTemplateColumns: columns.map((c) => c.width).join(' '), minWidth };
  const cellClass = (c: Column<R>, first: boolean) =>
    clsx(
      'flex min-w-0 items-center px-2 first:pl-(--gutter) last:pr-(--gutter)',
      c.align === 'left' ? 'justify-start' : 'justify-end text-right',
      first && 'sticky left-0 z-10 bg-(--row)',
      c.className,
    );
  const items = virtual ? v.getVirtualItems() : null;
  const line = (r: R, i: number, style?: CSSProperties) => (
    // biome-ignore lint/a11y/useSemanticElements: rows are positioned one by one, which table elements do not allow.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the row contains a link to the same place.
    <div
      key={rowKey(r)}
      role="row"
      aria-rowindex={i + 2}
      tabIndex={-1}
      className={clsx(
        'group num grid border-b bg-(--row) [--row:var(--base)] hoverable:hover:[--row:var(--s2)]',
        onRowClick && 'cursor-pointer',
      )}
      style={{ ...grid, height: rowHeight, ...style }}
      onClick={(e) => {
        if (onRowClick && !(e.target as HTMLElement).closest('a, button, input')) onRowClick(r);
      }}
    >
      {columns.map((c, ci) => (
        <div
          key={c.id}
          role={ci === 0 ? 'rowheader' : 'cell'}
          tabIndex={-1}
          className={cellClass(c, ci === 0)}
        >
          {c.cell(r, i)}
        </div>
      ))}
    </div>
  );

  return (
    // biome-ignore lint/a11y/useSemanticElements: see above.
    <div
      role="table"
      aria-label={label}
      aria-rowcount={rows.length + 1}
      className="-mx-(--gutter)"
      onPointerEnter={(e) => e.pointerType === 'mouse' && onPointerInside?.(true)}
      onPointerLeave={() => onPointerInside?.(false)}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: see above. */}
      <div
        ref={head}
        role="rowgroup"
        className="sticky z-20 overflow-hidden border-b bg-paper [--row:var(--base)]"
        style={{ top: stickyTop }}
      >
        {/* biome-ignore lint/a11y/useSemanticElements: see above. */}
        <div role="row" aria-rowindex={1} tabIndex={-1} className="grid h-8 text-ink-3 text-xs" style={grid}>
          {columns.map((c, i) => (
            // biome-ignore lint/a11y/useSemanticElements: see above.
            <div
              key={c.id}
              role="columnheader"
              tabIndex={-1}
              aria-sort={
                c.sortable
                  ? sort?.id === c.id
                    ? sort.dir === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : 'none'
                  : undefined
              }
              className={cellClass(c, i === 0)}
            >
              <Head c={c} sort={sort} onSort={onSort} />
            </div>
          ))}
        </div>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: see above. */}
      <div
        ref={body}
        role="rowgroup"
        className="overflow-x-auto overflow-y-hidden overscroll-x-contain"
        onScroll={(e) => {
          if (head.current) head.current.scrollLeft = e.currentTarget.scrollLeft;
        }}
      >
        {items ? (
          <div className="relative" style={{ height: v.getTotalSize(), minWidth }}>
            {items.map((it) =>
              line(rows[it.index]!, it.index, {
                position: 'absolute',
                insetInline: 0,
                top: 0,
                transform: `translateY(${it.start - margin}px)`,
              }),
            )}
          </div>
        ) : (
          rows.map((r, i) => line(r, i))
        )}
      </div>
    </div>
  );
}

/** Rows in the shape of the table that is coming, so nothing jumps when it arrives. */
export function TableSkeleton({ rows = 12, rowHeight = 40 }: { rows?: number; rowHeight?: number }) {
  return (
    <div aria-hidden="true" className="-mx-(--gutter)">
      <div className="h-8 border-b" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-b px-(--gutter)" style={{ height: rowHeight }}>
          <span className="skeleton size-5.5 rounded-full" />
          <span className="skeleton h-3" style={{ width: `${72 + ((i * 37) % 60)}px` }} />
          <span className="flex-1" />
          {[56, 44, 64].map((w, k) => (
            <span key={w} className={clsx('skeleton h-3', k === 2 && 'max-sm:hidden')} style={{ width: w }} />
          ))}
        </div>
      ))}
    </div>
  );
}
