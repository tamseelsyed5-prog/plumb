import {
  COLUMNS,
  formatCompact,
  formatFunding,
  formatPercent,
  formatPrice,
  formatUsd,
  type MarketRow,
  type NumericField,
} from '@plumb/core';
import { clsx } from 'clsx';
import { Link } from 'react-router';
import { Sparkline } from '../../charts/sparkline.tsx';
import { AssetIcon, StarButton } from '../../ui/asset.tsx';
import { LiveChange, LivePrice, Signed } from '../../ui/figure.tsx';
import type { Column } from '../../ui/table.tsx';

/** A column's value as text, the same way everywhere. */
export function formatField(field: NumericField, v: number | null): string {
  switch (COLUMNS[field].format) {
    case 'price':
      return formatPrice(v);
    case 'usd':
      return formatUsd(v);
    case 'percent':
      return formatPercent(v);
    case 'share':
      return formatPercent(v, { sign: false, digits: v !== null && Math.abs(v) < 0.1 ? 2 : 1 });
    case 'funding':
      return formatFunding(v);
    case 'supply':
      return formatCompact(v);
    default:
      return v === null ? '–' : field === 'rank' ? String(v) : v.toFixed(1);
  }
}

function Cell({ row, field }: { row: MarketRow; field: NumericField }) {
  if (field === 'price') return <LivePrice base={row.base} fallback={row.price} className="font-medium" />;
  if (field === 'change24h') return <LiveChange base={row.base} fallback={row.change24h} />;
  const v = row[field];
  const c = COLUMNS[field];
  if (c.signed) return <Signed value={v} format={(x) => formatField(field, x ?? null)} />;
  if (field.startsWith('rsi'))
    return (
      <span className={clsx(v !== null && (v >= 70 ? 'text-up' : v <= 30 ? 'text-down' : ''))}>
        {formatField(field, v)}
      </span>
    );
  return <span className={v === null ? 'text-ink-3' : undefined}>{formatField(field, v)}</span>;
}

const WIDTHS: Partial<Record<NumericField, number>> = {
  price: 96,
  marketCap: 96,
  volume24h: 96,
  fullyDilutedValue: 92,
  openInterest: 108,
  futuresVolume24h: 96,
  circulatingSupply: 100,
  fromHigh: 88,
  funding8h: 96,
};

export function marketColumns(
  fields: readonly NumericField[],
  wide: boolean,
  sparkline: boolean,
): Column<MarketRow>[] {
  const asset: Column<MarketRow> = {
    id: 'rank',
    header: 'Asset',
    help: 'Sort by market cap rank',
    width: wide ? 'minmax(250px, 1.8fr)' : '148px',
    align: 'left',
    sortable: true,
    firstSort: 'asc',
    className: 'gap-2.5',
    cell: (r) => (
      <>
        {wide && (
          <>
            <StarButton base={r.base} className="-ml-1.5" />
            <span className="w-6 shrink-0 text-right text-ink-3 text-xs">{r.rank ?? '–'}</span>
          </>
        )}
        <AssetIcon base={r.base} src={r.imageUrl} size={wide ? 22 : 26} />
        <Link to={`/asset/${r.base}`} className={clsx('min-w-0', wide && 'flex items-baseline gap-2')}>
          <span className="block font-semibold">{r.base}</span>
          <span className={clsx('block truncate text-ink-3', wide ? 'text-sm' : 'narrow text-xs')}>
            {r.name}
          </span>
        </Link>
      </>
    ),
  };
  const figures = fields.map((f): Column<MarketRow> => {
    const w = WIDTHS[f] ?? 76;
    return {
      id: f,
      header: COLUMNS[f].label,
      help: COLUMNS[f].help,
      width: wide ? `minmax(${w}px, 1fr)` : `${w}px`,
      sortable: true,
      cell: (r) => <Cell row={r} field={f} />,
    };
  });
  const spark: Column<MarketRow> = {
    id: 'sparkline',
    header: 'Last 7 days',
    width: wide ? '132px' : '112px',
    cell: (r) => <Sparkline values={r.sparkline} width={wide ? 108 : 92} />,
  };
  return sparkline ? [asset, ...figures, spark] : [asset, ...figures];
}

/** Total width of fixed-width columns, for the phone layout that scrolls sideways. */
export const columnsWidth = (cols: readonly Column<MarketRow>[]): number =>
  cols.reduce((s, c) => s + (Number(/(\d+)px/.exec(c.width)?.[1]) || 0), 0);
