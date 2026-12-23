import {
  type AssetDerivatives,
  DAY,
  type FundingSpread,
  formatDuration,
  formatPercent,
  formatUsd,
  fundingApr,
  fundingPer8h,
  fundingSpread,
  HOUR,
  PERP_VENUES,
  type PerpVenueId,
  VENUE_NAMES,
} from '@plumb/core';
import { useMemo, useState } from 'react';
import { ChartFrame } from '../../charts/frame.tsx';
import { TimeChart, timeTable } from '../../charts/time-chart.tsx';
import { useDesktop } from '../../lib/hooks.ts';
import { useDerivatives, useFundingHistory, useUniverse } from '../../lib/market.ts';
import { formatTime, useNow } from '../../lib/time.ts';
import { AssetIcon, VenueName, venueColor } from '../../ui/asset.tsx';
import { Field, Input, NumberInput, Segmented, Select } from '../../ui/controls.tsx';
import { Async, Empty, Skeleton, TextSkeleton } from '../../ui/feedback.tsx';
import { Signed } from '../../ui/figure.tsx';
import { Gate } from '../../ui/gate.tsx';
import { Hint } from '../../ui/overlay.tsx';
import { Section } from '../../ui/page.tsx';
import { type Column, DataTable, type Sort, TableSkeleton } from '../../ui/table.tsx';
import { formatApr, formatRate, payer, yearly } from './figures.ts';
import { DerivativesPage, FuturesAssetPicker, useAsset } from './frame.tsx';

type Unit = 'year' | '8h';
const inUnit = (rate8h: number, unit: Unit) => (unit === 'year' ? yearly(rate8h) : rate8h);
const formatIn = (unit: Unit) => (unit === 'year' ? formatApr : formatRate);

export default function Funding() {
  const { base, d, waiting, setBase } = useAsset();
  const [unit, setUnit] = useState<Unit>('year');
  const rates = useMemo(
    () =>
      (d?.quotes ?? [])
        .filter((q) => Number.isFinite(q.fundingRate))
        .map((q) => ({ venue: q.venue, apr: fundingApr(q.fundingRate, q.fundingIntervalHours) }))
        .sort((a, b) => a.apr - b.apr),
    [d],
  );
  const [low, high] = [rates[0], rates.at(-1)];
  const alike = low && high && high.apr - low.apr < 0.005;
  const apr = d ? yearly(d.funding8h) : Number.NaN;
  return (
    <DerivativesPage
      title={`${base} funding`}
      heading={
        d && payer(d.funding8h) === 'nobody' ? (
          `Nobody pays to hold ${base}`
        ) : d ? (
          <>
            {base} {payer(d.funding8h)} pay{' '}
            <Signed value={apr} format={() => formatPercent(Math.abs(apr), { sign: false, digits: 1 })} /> a
            year
          </>
        ) : waiting ? (
          <TextSkeleton lines={2} />
        ) : (
          `${base} funding`
        )
      }
      lead={
        low && high && low !== high && alike ? (
          'It costs about the same on every exchange.'
        ) : low && high && low !== high ? (
          <>
            Holding a long costs least on {VENUE_NAMES[low.venue]} (
            <Signed value={low.apr} format={formatApr} />) and most on {VENUE_NAMES[high.venue]} (
            <Signed value={high.apr} format={formatApr} />
            ).
          </>
        ) : waiting ? (
          <TextSkeleton lines={2} />
        ) : (
          'What one side of a perpetual pays the other to keep its price near spot.'
        )
      }
      actions={
        <>
          <Segmented
            label="Unit"
            value={unit}
            onChange={setUnit}
            options={[
              { value: 'year', label: '% a year' },
              { value: '8h', label: '% per 8 hours' },
            ]}
          />
          <FuturesAssetPicker value={base} onChange={setBase} />
        </>
      }
    >
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <History base={base} unit={unit} />
        <Now d={d} unit={unit} base={base} />
      </div>
      <Section>
        <Comparison unit={unit} />
      </Section>
    </DerivativesPage>
  );
}

const SPANS = { '7': '7D', '30': '30D', '90': '90D' } as const;
type Span = keyof typeof SPANS;

function History({ base, unit }: { base: string; unit: Unit }) {
  const [span, setSpan] = useState<Span>('30');
  const query = useFundingHistory(base, Number(span));
  const wide = useDesktop();
  const format = formatIn(unit);
  const series = useMemo(
    () =>
      (query.data ?? [])
        .filter((v) => v.points.length > 1)
        .map((v) => ({
          id: v.venue,
          label: VENUE_NAMES[v.venue],
          color: venueColor(v.venue),
          points: v.points.map((p) => ({
            time: Math.round(p.time / HOUR) * HOUR,
            value: inUnit(p.value, unit),
          })),
        })),
    [query.data, unit],
  );
  return (
    <ChartFrame
      title={`${base} funding over time`}
      hint="Rates as they were settled. Exchanges that pay every hour or every four hours are converted, so the lines compare like with like."
      legend={series.map((s) => ({ label: s.label, color: s.color, shape: 'line' }))}
      controls={
        <Segmented
          size="sm"
          label="Range"
          value={span}
          onChange={setSpan}
          options={(Object.keys(SPANS) as Span[]).map((s) => ({
            value: s,
            label: SPANS[s],
            title: `${s} days`,
          }))}
        />
      }
      table={timeTable(series, format)}
    >
      <Async
        query={query}
        what="funding history"
        skeleton={<Skeleton className="h-64.5 w-full lg:h-82" />}
        empty={{
          when: () => !series.length,
          title: 'No funding history',
          detail: `No exchange reports past funding for ${base}.`,
        }}
      >
        {() => (
          <TimeChart
            series={series}
            height={wide ? 300 : 230}
            format={format}
            zero
            label={`${base} funding rate by exchange`}
          />
        )}
      </Async>
    </ChartFrame>
  );
}

/** Each exchange now, and what a long there has really paid. */
function Now({ d, unit, base }: { d: AssetDerivatives | undefined; unit: Unit; base: string }) {
  const now = useNow(30_000);
  const history = useFundingHistory(base, 30).data;
  const paid = useMemo(() => {
    const from = Date.now() - 30 * DAY;
    return new Map(
      (history ?? []).map((v) => {
        const points = v.points.filter((p) => p.time >= from);
        // Averaged over the days there are, so an exchange with a shorter record is not made to look cheap.
        const mean = points.reduce((s, p) => s + p.value, 0) / points.length;
        return [v.venue, points.length > 3 ? mean * ((30 * DAY) / (8 * HOUR)) : null];
      }),
    );
  }, [history]);
  if (!d) return <Skeleton className="h-60 w-full" />;
  return (
    <section aria-label="By exchange" className="min-w-0">
      <h2 className="mb-3 flex min-h-8 items-center gap-1.5 text-base">
        By exchange
        <Hint label="What the columns mean">
          The rate for the period under way, the time until it is paid, and what holding a long for the last
          30 days cost in total. Below zero, the long was paid.
        </Hint>
      </h2>
      <table className="num w-full text-sm">
        <thead className="text-ink-3 text-xs">
          <tr className="border-b">
            {['Exchange', 'Now', 'Paid in', 'Cost, 30 days'].map((h, i) => (
              <th
                key={h}
                scope="col"
                className={i ? 'py-1.5 pl-3 text-right font-normal' : 'py-1.5 text-left font-normal'}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {PERP_VENUES.map((v) => {
            const q = d.quotes.find((x) => x.venue === v);
            if (!q) return null;
            return (
              <tr key={v} className="border-b last:border-0">
                <th scope="row" className="py-2.5 text-left font-normal">
                  <VenueName venue={v} />
                </th>
                <td className="py-2.5 pl-3 text-right font-medium">
                  <Signed
                    value={inUnit(fundingPer8h(q.fundingRate, q.fundingIntervalHours), unit)}
                    format={formatIn(unit)}
                  />
                </td>
                <td
                  className="whitespace-nowrap py-2.5 pl-3 text-right text-ink-2"
                  title={q.nextFundingTime ? formatTime(q.nextFundingTime, 'full') : undefined}
                >
                  {q.nextFundingTime && q.nextFundingTime > now
                    ? formatDuration(q.nextFundingTime - now)
                    : '–'}
                </td>
                <td className="py-2.5 pl-3 text-right">
                  <Signed value={paid.get(v) ?? null} format={(x) => formatPercent(x, { digits: 2 })} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

const SIZES = [
  { value: '0', label: 'Any size' },
  { value: '1000000', label: 'Over $1M open' },
  { value: '10000000', label: 'Over $10M open' },
  { value: '100000000', label: 'Over $100M open' },
];

function Comparison({ unit }: { unit: Unit }) {
  const { rows } = useDerivatives();
  const [mode, setMode] = useState<'rates' | 'gaps'>('rates');
  const [query, setQuery] = useState('');
  const [min, setMin] = useState('10000000');
  const shown = useMemo(() => {
    const q = query.trim().toUpperCase();
    return rows.filter((r) => r.openInterest >= Number(min) && (!q || r.base.includes(q)));
  }, [rows, query, min]);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented
          label="Compare"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'rates', label: 'Rates by exchange' },
            { value: 'gaps', label: 'Funding gaps' },
          ]}
        />
        <span className="flex-1" />
        <Input
          aria-label="Filter assets"
          placeholder="Filter assets"
          className="h-7.5! w-36! coarse:h-10!"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Select
          compact
          aria-label="Smallest open interest"
          value={min}
          onChange={(e) => setMin(e.target.value)}
        >
          {SIZES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </Select>
      </div>
      {!rows.length ? (
        <TableSkeleton />
      ) : mode === 'rates' ? (
        <Rates rows={shown} unit={unit} />
      ) : (
        <Gate feature="derivatives.arbitrage">
          <Gaps rows={shown} />
        </Gate>
      )}
    </>
  );
}

function useAssetCell() {
  const universe = useUniverse().data?.data;
  const images = useMemo(() => new Map(universe?.map((a) => [a.base, a.imageUrl])), [universe]);
  return (base: string) => (
    <span className="flex items-center gap-2.5">
      <AssetIcon base={base} src={images.get(base)} size={20} />
      <span className="font-medium">{base}</span>
    </span>
  );
}

const rateOn = (r: AssetDerivatives, v: PerpVenueId): number => {
  const q = r.quotes.find((x) => x.venue === v);
  return q ? fundingPer8h(q.fundingRate, q.fundingIntervalHours) : Number.NaN;
};

/** A tint that grows with the rate and is full at 60% a year. The figure itself keeps the text color. */
function tint(rate8h: number): string | undefined {
  if (!Number.isFinite(rate8h)) return undefined;
  const k = Math.min(1, Math.abs(yearly(rate8h)) / 0.6) ** 0.7;
  return k < 0.06
    ? undefined
    : `color-mix(in srgb, var(--${rate8h < 0 ? 'down' : 'up'}) ${Math.round(k * 42)}%, transparent)`;
}

function Rates({ rows, unit }: { rows: AssetDerivatives[]; unit: Unit }) {
  const [sort, setSort] = useState<Sort>({ id: 'openInterest', dir: 'desc' });
  const asset = useAssetCell();
  const { setBase } = useAsset();
  const format = formatIn(unit);
  const columns = useMemo((): Column<AssetDerivatives>[] => {
    const cell = (v: number) => (
      <span className="-mx-1.5 rounded-sm px-1.5 py-1" style={{ background: tint(v) }}>
        {format(inUnit(v, unit))}
      </span>
    );
    return [
      {
        id: 'base',
        header: 'Asset',
        width: 'minmax(7.5rem, 1.3fr)',
        align: 'left',
        sortable: true,
        firstSort: 'asc',
        cell: (r) => asset(r.base),
      },
      {
        id: 'openInterest',
        header: 'Open interest',
        width: 'minmax(7.5rem, 1fr)',
        sortable: true,
        cell: (r) => formatUsd(r.openInterest),
      },
      {
        id: 'funding8h',
        header: 'Average',
        help: 'Weighted by open interest',
        width: 'minmax(6rem, 1fr)',
        sortable: true,
        cell: (r) => cell(r.funding8h),
      },
      ...PERP_VENUES.map(
        (v): Column<AssetDerivatives> => ({
          id: v,
          header: VENUE_NAMES[v],
          width: 'minmax(6.5rem, 1fr)',
          sortable: true,
          cell: (r) => {
            const rate = rateOn(r, v);
            return Number.isFinite(rate) ? cell(rate) : <span className="text-ink-3">–</span>;
          },
        }),
      ),
    ];
  }, [asset, format, unit]);
  const sorted = useMemo(() => {
    const value = (r: AssetDerivatives): number | string =>
      sort.id === 'base'
        ? r.base
        : sort.id === 'openInterest'
          ? r.openInterest
          : sort.id === 'funding8h'
            ? r.funding8h
            : rateOn(r, sort.id as PerpVenueId);
    return sortBy(rows, value, sort.dir);
  }, [rows, sort]);
  if (!rows.length) return <Empty title="No assets match">Try a smaller size or another name.</Empty>;
  return (
    <DataTable
      label="Funding rates by exchange"
      rows={sorted}
      columns={columns}
      rowKey={(r) => r.base}
      sort={sort}
      onSort={setSort}
      minWidth={740}
      onRowClick={(r) => {
        setBase(r.base);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }}
    />
  );
}

/** Sorts a copy. Missing figures always come last. */
function sortBy<R>(rows: readonly R[], value: (r: R) => number | string, dir: 'asc' | 'desc'): R[] {
  const k = dir === 'asc' ? 1 : -1;
  return rows
    .map((r) => ({ r, v: value(r) }))
    .sort((a, b) => {
      if (typeof a.v === 'string') return k * a.v.localeCompare(String(b.v));
      const [x, y] = [a.v, b.v as number];
      return Number.isFinite(x) && Number.isFinite(y)
        ? k * (x - y)
        : Number(Number.isFinite(y)) - Number(Number.isFinite(x));
    })
    .map((x) => x.r);
}

/**
 * Long where funding is lowest and short where it is highest: price moves cancel out and the difference in
 * funding is left. Costs are worked out for the person's own size and fees.
 */
function Gaps({ rows }: { rows: AssetDerivatives[] }) {
  const [size, setSize] = useState<number | null>(10_000);
  const [fee, setFee] = useState<number | null>(0.05);
  const [sort, setSort] = useState<Sort>({ id: 'apr', dir: 'desc' });
  const asset = useAssetCell();
  const gaps = useMemo(() => rows.flatMap((r) => fundingSpread(r.quotes) ?? []), [rows]);
  // Both sides are opened and closed, so the fee is paid four times.
  const cost = (4 * (fee ?? 0)) / 100;
  const columns = useMemo(
    (): Column<FundingSpread>[] => [
      {
        id: 'base',
        header: 'Asset',
        width: 'minmax(7.5rem, 1.2fr)',
        align: 'left',
        sortable: true,
        firstSort: 'asc',
        cell: (g) => asset(g.base),
      },
      {
        id: 'long',
        header: 'Buy on',
        width: 'minmax(7.5rem, 1fr)',
        align: 'left',
        cell: (g) => <VenueName venue={g.longVenue} />,
      },
      {
        id: 'short',
        header: 'Sell on',
        width: 'minmax(7.5rem, 1fr)',
        align: 'left',
        cell: (g) => <VenueName venue={g.shortVenue} />,
      },
      {
        id: 'apr',
        header: 'Gap a year',
        help: 'Before fees, if both rates stayed as they are',
        width: 'minmax(6.5rem, 1fr)',
        sortable: true,
        cell: (g) => <span className="font-medium">{formatPercent(g.apr, { sign: false, digits: 1 })}</span>,
      },
      {
        id: 'day',
        header: 'Income a day',
        help: 'For the size on each side',
        width: 'minmax(6.5rem, 1fr)',
        cell: (g) => formatUsd((g.apr / 365) * (size ?? 0)),
      },
      {
        id: 'cover',
        header: 'Covers fees in',
        help: 'How long the gap has to last to pay for opening and closing both sides',
        width: 'minmax(7rem, 1fr)',
        cell: (g) => (g.apr > 0 ? formatDuration((cost / g.apr) * 365 * DAY) : '–'),
      },
      {
        id: 'capacity',
        header: 'Smaller side open',
        help: 'Open interest on the smaller of the two exchanges. Your size should be a small part of it.',
        width: 'minmax(8rem, 1fr)',
        sortable: true,
        cell: (g) => formatUsd(g.capacity),
      },
    ],
    [asset, size, cost],
  );
  const sorted = useMemo(
    () =>
      sortBy(
        gaps,
        (g) => (sort.id === 'base' ? g.base : sort.id === 'capacity' ? g.capacity : g.apr),
        sort.dir,
      ),
    [gaps, sort],
  );
  if (!gaps.length)
    return <Empty title="No gaps match">Only assets that trade on at least two exchanges appear here.</Empty>;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-x-4 gap-y-3">
        <Field label="Size on each side" className="w-36">
          {(p) => <NumberInput {...p} value={size} onChange={setSize} unit="USD" />}
        </Field>
        <Field label="Fee per trade" className="w-28">
          {(p) => <NumberInput {...p} value={fee} onChange={setFee} unit="%" />}
        </Field>
        <p className="max-w-[60ch] pb-1 text-ink-2 text-sm">
          Rates change with every payment, and the two prices can drift apart. A gap that does not outlast its
          fees loses money.
        </p>
      </div>
      <DataTable
        label="Funding gaps between exchanges"
        rows={sorted}
        columns={columns}
        rowKey={(g) => g.base}
        sort={sort}
        onSort={setSort}
        minWidth={860}
      />
    </>
  );
}
