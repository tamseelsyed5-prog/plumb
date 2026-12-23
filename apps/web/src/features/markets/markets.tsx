import {
  applyFilters,
  breadth,
  COLUMN_PRESETS,
  formatPercent,
  formatUsd,
  isRiskAsset,
  isWrapped,
  type MarketRow,
  type NumericField,
  sortRows,
} from '@plumb/core';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { HeatLegend, Treemap } from '../../charts/treemap.tsx';
import { useDesktop } from '../../lib/hooks.ts';
import { useDoc } from '../../lib/library.ts';
import { useFearGreed, useGlobal, useRows } from '../../lib/market.ts';
import { AssetIcon } from '../../ui/asset.tsx';
import { Button } from '../../ui/button.tsx';
import { Segmented } from '../../ui/controls.tsx';
import { Empty, Failed, Skeleton, TextSkeleton } from '../../ui/feedback.tsx';
import { LiveChange, LivePrice, Signed, Stat } from '../../ui/figure.tsx';
import { Page, Section } from '../../ui/page.tsx';
import { DataTable, TableSkeleton } from '../../ui/table.tsx';
import { columnsWidth, marketColumns } from './cells.tsx';
import { FilterBar } from './filters.tsx';
import { DEFAULT_VIEW, type MarketView, readView, writeView } from './state.ts';

export default function Markets() {
  const { rows, universe } = useRows(3_000);
  const [params, setParams] = useSearchParams();
  const view = useMemo(() => readView(params), [params]);
  const setView = useCallback(
    (v: MarketView) => setParams(writeView(v), { replace: true, preventScrollReset: true }),
    [setParams],
  );
  return (
    <Page title="Markets" heading={<Headline rows={rows} />} lead={<Lead rows={rows} />}>
      <Totals />
      {rows || !universe.error ? <Overview rows={rows} /> : null}
      <Section className="pt-4">
        {!rows ? (
          universe.error ? (
            <Failed what="the market list" error={universe.error} retry={() => void universe.refetch()} />
          ) : (
            <TableSkeleton rows={14} />
          )
        ) : (
          <MarketTable rows={rows} view={view} onChange={setView} />
        )}
      </Section>
      {universe.data && (
        <p className="mt-4 text-2xs text-ink-3">
          {universe.data.via}
          {universe.data.data.some((a) => a.estimated) &&
            '. Market caps are estimated from stored supply figures.'}
        </p>
      )}
    </Page>
  );
}

function Headline({ rows }: { rows: MarketRow[] | undefined }) {
  const g = useGlobal().data?.data;
  // Every one of these takes two lines on a phone.
  if (!g || !rows) return <TextSkeleton lines={2} />;
  const c = g.marketCapChange24h;
  if (Math.abs(c) < 0.003) return 'The market has hardly moved today';
  return (
    <>
      The market is {c > 0 ? 'up' : 'down'}{' '}
      <span className={c > 0 ? 'text-up' : 'text-down'}>
        {formatPercent(Math.abs(c), { sign: false, digits: 1 })}
      </span>{' '}
      today
    </>
  );
}

/** Says what the headline hides: who moved against it, and how broad it was. */
function Lead({ rows }: { rows: MarketRow[] | undefined }) {
  if (!rows) return <TextSkeleton lines={2} />;
  const pool = rows.filter((r) => isRiskAsset(r) && !isWrapped(r.base) && r.rank !== null);
  const large = pool
    .filter((r) => r.change24h !== null)
    .slice(0, 10)
    .sort((a, b) => b.change24h! - a.change24h!);
  const top = pool.slice(0, 100);
  const b = breadth(top.map((r) => r.change24h));
  const [best, worst] = [large[0], large.at(-1)];
  if (!best || !worst) return null;
  return (
    <>
      Among the ten largest, {best.name} did best (<Signed value={best.change24h} />) and {worst.name} worst (
      <Signed value={worst.change24h} />
      ). {b.advancing} of the top {top.length} are up.
    </>
  );
}

/** On wide screens these sit in the top bar already. */
function Totals() {
  const g = useGlobal().data?.data;
  const fg = useFearGreed().data?.data.at(-1)?.value;
  return (
    <dl className="mt-4 grid grid-cols-4 gap-3 border-y py-2.5 lg:hidden">
      <Stat label="Market cap" value={g ? formatUsd(g.marketCap) : '–'} />
      <Stat label="Volume" value={g ? formatUsd(g.volume24h) : '–'} />
      <Stat label="BTC share" value={g ? formatPercent(g.btcDominance, { sign: false, digits: 1 }) : '–'} />
      <Stat label="Fear/greed" value={fg !== undefined ? Math.round(fg) : '–'} />
    </dl>
  );
}

type SizeBy = 'volume24h' | 'marketCap' | 'openInterest';
const SIZES: { value: SizeBy; label: string }[] = [
  { value: 'volume24h', label: 'Volume' },
  { value: 'marketCap', label: 'Market cap' },
  { value: 'openInterest', label: 'Open interest' },
];

function Overview({ rows }: { rows: MarketRow[] | undefined }) {
  const wide = useDesktop();
  const [by, setBy] = useState<SizeBy>('volume24h');
  const height = wide ? 232 : 188;
  const items = useMemo(
    () =>
      sortRows(
        (rows ?? []).filter((r) => isRiskAsset(r) && !isWrapped(r.base) && (r[by] ?? 0) > 0),
        by,
        'desc',
      )
        .slice(0, wide ? 48 : 26)
        .map((r) => ({
          id: r.base,
          label: r.base,
          size: r[by]!,
          change: r.change24h,
          to: `/asset/${r.base}`,
          detail: `${r.name}, ${SIZES.find((s) => s.value === by)!.label.toLowerCase()} ${formatUsd(r[by])}`,
        })),
    [rows, by, wide],
  );
  return (
    <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <section aria-label="Market map">
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <Segmented size="sm" label="Size tiles by" value={by} onChange={setBy} options={SIZES} />
          <span className="ml-auto" />
          <HeatLegend />
        </div>
        {rows ? (
          <Treemap items={items} height={height} label="Assets by size, colored by 24-hour change" />
        ) : (
          <Skeleton className="w-full" />
        )}
        {!rows && <div style={{ height: height - 4 }} />}
      </section>
      <Movers rows={rows} count={wide ? 6 : 4} />
    </div>
  );
}

type Mover = 'up' | 'down' | 'volume';
function Movers({ rows, count }: { rows: MarketRow[] | undefined; count: number }) {
  const [kind, setKind] = useState<Mover>('up');
  const top = useMemo(() => {
    // Tiny caps would fill this list with noise on most days.
    const pool = (rows ?? []).filter(
      (r) => isRiskAsset(r) && !isWrapped(r.base) && (r.marketCap ?? 0) > 50e6,
    );
    return (
      kind === 'volume'
        ? sortRows(pool, 'volumeToCap', 'desc')
        : sortRows(pool, 'change24h', kind === 'up' ? 'desc' : 'asc')
    ).slice(0, count);
  }, [rows, kind, count]);
  return (
    <section aria-label="Movers" className="min-w-0">
      <div className="mb-2 flex">
        <Segmented
          size="sm"
          className="w-full"
          label="Movers"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'up', label: 'Rising' },
            { value: 'down', label: 'Falling' },
            { value: 'volume', label: 'Most active' },
          ]}
        />
      </div>
      <ul className="num border-t">
        {top.map((r) => (
          <li key={r.base} className="border-b">
            <Link to={`/asset/${r.base}`} className="row-lit flex h-9.5 items-center gap-2.5">
              <AssetIcon base={r.base} src={r.imageUrl} size={20} />
              <span className="font-semibold">{r.base}</span>
              <span className="min-w-0 truncate text-ink-3 text-sm">{r.name}</span>
              <span className="ml-auto text-ink-2 text-sm">
                {kind === 'volume' ? formatUsd(r.volume24h) : <LivePrice base={r.base} fallback={r.price} />}
              </span>
              <LiveChange base={r.base} fallback={r.change24h} className="w-16 text-right font-medium" />
            </Link>
          </li>
        ))}
        {!rows &&
          Array.from({ length: count }, (_, i) => (
            <li key={i} className="flex h-9.5 items-center gap-3 border-b">
              <Skeleton className="size-5 rounded-full" />
              <Skeleton className="h-3 w-24" />
              <Skeleton className="ml-auto h-3 w-16" />
            </li>
          ))}
      </ul>
    </section>
  );
}

function MarketTable({
  rows,
  view,
  onChange,
}: {
  rows: MarketRow[];
  view: MarketView;
  onChange(v: MarketView): void;
}) {
  const wide = useDesktop();
  const navigate = useNavigate();
  const list = useDoc('watchlist', view.list ?? '')?.data.bases;
  const [inside, setInside] = useState(false);
  const order = useRef<{ key: string; ids: string[] }>({ key: '', ids: [] });

  const group = useMemo(
    () =>
      rows.filter((r) => view.group === 'all' || (view.group === 'crypto') === (r.assetClass === 'crypto')),
    [rows, view.group],
  );
  const shown = useMemo(() => {
    const pool = view.list ? rows.filter((r) => list?.includes(r.base)) : group;
    const sorted = sortRows(
      applyFilters(pool, view.filters, view.sector ?? undefined),
      view.sort.id as NumericField,
      view.sort.dir,
    );
    // While the pointer is over the table, rows keep their places: nothing should move just before a click.
    const key = JSON.stringify(view);
    if (inside && order.current.key === key) {
      const at = new Map(order.current.ids.map((id, i) => [id, i]));
      return sorted.sort((a, b) => (at.get(a.base) ?? 1e9) - (at.get(b.base) ?? 1e9));
    }
    order.current = { key, ids: sorted.map((r) => r.base) };
    return sorted;
  }, [rows, group, list, view, inside]);

  const columns = useMemo(() => {
    const fields = COLUMN_PRESETS.find((p) => p.id === view.preset)!.columns;
    return marketColumns(fields, wide, view.preset === 'overview' || view.preset === 'performance');
  }, [view.preset, wide]);

  return (
    <>
      <FilterBar view={view} onChange={onChange} all={group} shown={shown} />
      {shown.length === 0 ? (
        view.list && !list?.length ? (
          <Empty
            title="This watchlist is empty"
            action={<Button onClick={() => onChange({ ...view, list: null })}>Show all assets</Button>}
          >
            Select the star beside any asset to keep it here.
          </Empty>
        ) : (
          <Empty
            title="No asset matches these filters"
            action={
              <Button onClick={() => onChange({ ...DEFAULT_VIEW, preset: view.preset })}>
                Clear filters
              </Button>
            }
          >
            Assets without a value for a filtered figure are left out.
          </Empty>
        )
      ) : (
        <DataTable
          label="Markets"
          rows={shown}
          columns={columns}
          rowKey={(r) => r.base}
          rowHeight={wide ? 40 : 54}
          minWidth={wide ? 980 : columnsWidth(columns) + 24}
          sort={view.sort}
          onSort={(sort) => onChange({ ...view, sort })}
          onPointerInside={setInside}
          onRowClick={(r) => navigate(`/asset/${r.base}`)}
        />
      )}
    </>
  );
}
