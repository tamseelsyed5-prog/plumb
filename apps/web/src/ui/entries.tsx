import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { useTablet } from '../lib/hooks.ts';

export interface Col<R> {
  head: string;
  cell(r: R): ReactNode;
  left?: boolean;
}

/** A plain table on wide screens and stacked entries on phones, from one list of columns. */
export function Entries<R>({
  label,
  first = 'Market',
  rows,
  rowKey,
  title,
  columns,
  action,
  compact,
}: {
  label: string;
  /** Heading of the first column. */
  first?: string;
  rows: readonly R[];
  rowKey(r: R): string;
  title(r: R): ReactNode;
  columns: readonly Col<R>[];
  action?(r: R): ReactNode;
  /** One short row for phones, in place of every column under the title. */
  compact?(r: R): ReactNode;
}) {
  const wide = useTablet();
  if (!wide)
    return (
      <ul aria-label={label} className="num text-sm">
        {rows.map((r) => (
          <li key={rowKey(r)} className="border-b py-3">
            {compact ? (
              compact(r)
            ) : (
              <>
                <div className="flex items-center justify-between gap-3 text-base">
                  {title(r)}
                  {action?.(r)}
                </div>
                <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-2">
                  {columns.map((c) => (
                    <div key={c.head} className="min-w-0">
                      <dt className="text-2xs text-ink-3">{c.head}</dt>
                      <dd className="truncate">{c.cell(r)}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
          </li>
        ))}
      </ul>
    );
  return (
    <div className="-mx-2 overflow-x-auto px-2">
      <table className="num w-full whitespace-nowrap text-sm">
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr className="border-b text-ink-3 text-xs">
            <th scope="col" className="py-2 pr-4 text-left font-normal">
              {first}
            </th>
            {columns.map((c) => (
              <th
                key={c.head}
                scope="col"
                className={clsx('px-3 py-2 font-normal', c.left ? 'text-left' : 'text-right')}
              >
                {c.head}
              </th>
            ))}
            {action && (
              <th className="py-2 pl-3">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} className="row-lit border-b">
              <th scope="row" className="py-1.5 pr-4 text-left font-normal">
                {title(r)}
              </th>
              {columns.map((c) => (
                <td key={c.head} className={clsx('px-3 py-1.5', c.left ? 'text-left' : 'text-right')}>
                  {c.cell(r)}
                </td>
              ))}
              {action && <td className="py-1.5 pl-3 text-right">{action(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
