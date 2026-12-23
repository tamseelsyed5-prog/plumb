import { clsx } from 'clsx';
import { Download, Table } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { DEMO } from '../config.ts';
import { downloadText, toCsv } from '../lib/csv.ts';
import { useFeature } from '../lib/session.ts';
import { formatTime } from '../lib/time.ts';
import { IconButton } from '../ui/button.tsx';
import { Hint } from '../ui/overlay.tsx';
import { Scroller } from '../ui/scroller.tsx';

export interface TableTwin {
  head: string[];
  rows: (string | number | null)[][];
  /** Turns a raw cell into text. Raw values go into the CSV. */
  show?(value: string | number | null, column: number): string;
}

export interface LegendItem {
  label: string;
  color: string;
  value?: ReactNode;
  shape?: 'line' | 'dash' | 'block';
}

const SWATCH = {
  line: 'h-0.5 w-3 rounded-full',
  dash: 'w-3.5 border-t-2 border-dashed',
  block: 'size-2.5 rounded-[2px]',
};

export function Legend({ items, className }: { items: readonly LegendItem[]; className?: string }) {
  return (
    <ul className={clsx('flex flex-wrap gap-x-4 gap-y-1 text-ink-2 text-xs', className)}>
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5 whitespace-nowrap">
          <span
            aria-hidden="true"
            className={SWATCH[i.shape ?? 'block']}
            style={{ [i.shape === 'dash' ? 'borderColor' : 'background']: i.color }}
          />
          {i.label}
          {i.value != null && <span className="num text-ink">{i.value}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Where figures come from, and when they were read or since when they are recorded. */
export function Provenance({ via, asOf, since }: { via: string; asOf?: number; since?: number }) {
  return (
    <p className="mt-2 text-2xs text-ink-3">
      {via}
      {since ? ` since ${formatTime(since, 'full')}` : asOf ? `, ${formatTime(asOf)}` : ''}
    </p>
  );
}

/**
 * Everything around a chart: its title, controls, legend and source, plus the same numbers as a table for
 * anyone who would rather read or copy them.
 */
export function ChartFrame({
  title,
  hint,
  controls,
  legend,
  source,
  table,
  children,
  className,
  level = 'h2',
}: {
  title: string;
  hint?: ReactNode;
  controls?: ReactNode;
  legend?: readonly LegendItem[];
  source?: { via: string; asOf?: number; since?: number };
  table?: () => TableTwin;
  children: ReactNode;
  className?: string;
  level?: 'h2' | 'h3';
}) {
  const [asTable, setAsTable] = useState(false);
  const canExport = useFeature('export.csv') && !DEMO;
  const H = level;
  const twin = asTable ? table?.() : undefined;
  return (
    <section className={clsx('min-w-0', className)} aria-label={title}>
      <header className="mb-3 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
        <H className="flex items-center gap-1.5 text-base">
          {title}
          {hint && <Hint label={title}>{hint}</Hint>}
        </H>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
          {controls}
          {table && (
            <span className="flex">
              {twin && canExport && (
                <IconButton
                  label="Download CSV"
                  onClick={() =>
                    downloadText(
                      `${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}.csv`,
                      toCsv(twin.head, twin.rows),
                    )
                  }
                >
                  <Download size={15} />
                </IconButton>
              )}
              <IconButton
                label={asTable ? 'Show as chart' : 'Show as table'}
                pressed={asTable}
                onClick={() => setAsTable((v) => !v)}
              >
                <Table size={15} />
              </IconButton>
            </span>
          )}
        </div>
      </header>
      {legend && legend.length > 1 && !twin && <Legend items={legend} className="mb-3" />}
      {twin ? <TwinTable title={title} twin={twin} /> : children}
      {source && <Provenance {...source} />}
    </section>
  );
}

function TwinTable({ title, twin }: { title: string; twin: TableTwin }) {
  return (
    <Scroller label={`${title}, as a table`} className="max-h-80 border-y">
      <table className="num w-full text-sm">
        <caption className="sr-only">{title}</caption>
        <thead className="sticky top-0 bg-paper text-ink-3 text-xs">
          <tr className="border-b">
            {twin.head.map((h, i) => (
              <th
                key={h}
                scope="col"
                className={clsx('px-2 py-1.5 font-normal first:pl-0', i ? 'text-right' : 'text-left')}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {twin.rows.map((r, ri) => (
            <tr key={ri} className="border-b last:border-0">
              {r.map((c, i) => (
                <td
                  key={i}
                  className={clsx('whitespace-nowrap px-2 py-1.5 first:pl-0', i ? 'text-right' : 'text-left')}
                >
                  {twin.show ? twin.show(c, i) : (c ?? '–')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Scroller>
  );
}
