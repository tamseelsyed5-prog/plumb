import {
  type AssetDerivatives,
  formatLevel,
  formatPercent,
  formatPrice,
  formatUsd,
  formatUsdPrice,
  type Positioning,
  readPositioning,
  VENUE_NAMES,
} from '@plumb/core';
import { useMemo, useState } from 'react';
import { BarList } from '../../charts/bars.tsx';
import { ChartFrame } from '../../charts/frame.tsx';
import { type Series, TimeChart, timeTable, useCursor } from '../../charts/time-chart.tsx';
import { useDesktop } from '../../lib/hooks.ts';
import {
  useBars,
  useDerivatives,
  useMainMarket,
  useOpenInterestHistory,
  useUniverse,
} from '../../lib/market.ts';
import { together } from '../../lib/series.ts';
import { AssetIcon, VenueName, venueColor } from '../../ui/asset.tsx';
import { Async, Skeleton, TextSkeleton } from '../../ui/feedback.tsx';
import { Signed } from '../../ui/figure.tsx';
import { Hint } from '../../ui/overlay.tsx';
import { RANGES, type Range, spanOf } from './figures.ts';
import { DerivativesPage, FuturesAssetPicker, RangePicker, useAsset } from './frame.tsx';

const MEANING: Record<Positioning, string> = {
  'longs opening': 'New longs are backing the rise.',
  'shorts covering': 'The rise comes from shorts closing, not from new buyers.',
  'shorts opening': 'New shorts are pressing the fall.',
  'longs closing': 'The fall comes from longs closing, not from new sellers.',
};

export default function OpenInterest() {
  const { base, d, setBase } = useAsset();
  const [range, setRange] = useState<Range>('7d');
  const { interval, limit } = RANGES[range];
  const query = useOpenInterestHistory(base, interval, limit);
  const key = useMainMarket(base)?.key ?? null;
  const bars = useBars(key, interval, limit);
  const wide = useDesktop();
  const cursor = useCursor();
  const series = useMemo(
    () =>
      together(
        (query.data ?? [])
          .filter((v) => v.points.length > 1)
          .map(
            (v): Series => ({
              id: v.venue,
              label: VENUE_NAMES[v.venue],
              color: venueColor(v.venue),
              points: v.points,
            }),
          ),
      ),
    [query.data],
  );
  const price = useMemo(() => {
    const from = series[0]?.points[0]?.time ?? 0;
    return [
      {
        id: 'price',
        label: 'Price',
        color: 'var(--ink)',
        points: (bars.data ?? []).filter((b) => b.time >= from).map((b) => ({ time: b.time, value: b.open })),
      },
    ];
  }, [bars.data, series]);

  const span = spanOf(range, series[0]?.points[0]?.time);
  const now = series.reduce((s, v) => s + (v.points.at(-1)?.value ?? 0), 0);
  const before = series.reduce((s, v) => s + (v.points[0]?.value ?? 0), 0);
  const change = before ? now / before - 1 : Number.NaN;
  const first = price[0]!.points[0]?.value;
  const last = bars.data?.at(-1)?.close;
  const priceChange = first && last ? last / first - 1 : Number.NaN;
  const reading = readPositioning(priceChange, change);
  const settled = !query.isPlaceholderData && !bars.isPlaceholderData;
  const waiting = query.isPending || !settled;
  /** Exchanges that report a figure now but offer no history. */
  const missing =
    d && query.data
      ? d.quotes.filter((q) => !series.some((s) => s.id === q.venue)).map((q) => VENUE_NAMES[q.venue])
      : [];

  return (
    <DerivativesPage
      title={`${base} open interest`}
      heading={
        Number.isFinite(change) && settled ? (
          Math.abs(change) < 0.005 ? (
            `${base} open interest is steady ${span.over}`
          ) : (
            <>
              {base} open interest {change > 0 ? 'rose' : 'fell'}{' '}
              <Signed
                value={change}
                format={() => formatPercent(Math.abs(change), { sign: false, digits: 1 })}
              />{' '}
              {span.within}
            </>
          )
        ) : waiting ? (
          <TextSkeleton lines={2} />
        ) : (
          `${base} open interest`
        )
      }
      lead={
        Number.isFinite(priceChange) && settled ? (
          <>
            The price {priceChange >= 0 ? 'rose' : 'fell'}{' '}
            <Signed
              value={priceChange}
              format={() => formatPercent(Math.abs(priceChange), { sign: false, digits: 1 })}
            />{' '}
            over the same time. {reading && MEANING[reading]}
          </>
        ) : waiting ? (
          <TextSkeleton lines={2} />
        ) : (
          'The value of all perpetual contracts that are still open.'
        )
      }
      actions={<FuturesAssetPicker value={base} onChange={setBase} />}
    >
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="min-w-0">
          <ChartFrame
            title="Open interest"
            hint="Every contract has a buyer and a seller, so this says how much is at stake, not which way it leans. When it grows, new positions are being opened."
            legend={series.map((s) => ({ label: s.label, color: s.color }))}
            controls={<RangePicker value={range} onChange={setRange} />}
            table={timeTable([...series, ...price], (v) => (v < 1e6 ? formatPrice(v) : formatUsd(v)))}
          >
            <Async
              query={query}
              what="open interest"
              skeleton={<Skeleton className="h-67 w-full lg:h-82" />}
              empty={{
                when: () => !series.length,
                title: 'No history',
                detail: `No exchange publishes past open interest for ${base}.`,
              }}
            >
              {() => (
                <TimeChart
                  series={series}
                  shape="stack"
                  height={wide ? 300 : 240}
                  format={formatUsd}
                  label={`${base} open interest by exchange`}
                  showTotal
                  cursor={cursor}
                />
              )}
            </Async>
          </ChartFrame>
          {missing.length > 0 && series.length > 0 && (
            <p className="mt-2 text-ink-3 text-xs">
              {missing.join(' and ')} publish{missing.length === 1 ? 'es' : ''} no history, so the chart
              leaves {missing.length === 1 ? 'it' : 'them'} out.
            </p>
          )}
          <ChartFrame title="Price" level="h3" className="mt-6">
            <Async
              query={bars}
              what="prices"
              skeleton={<Skeleton className="h-36 w-full" />}
              empty={{ when: (b) => b.length < 2, title: 'No price history' }}
            >
              {() => (
                <TimeChart
                  series={price}
                  height={150}
                  format={formatUsdPrice}
                  axisFormat={formatLevel}
                  label={`${base} price`}
                  cursor={cursor}
                />
              )}
            </Async>
          </ChartFrame>
        </div>
        <aside className="min-w-0">
          <ByExchange d={d} series={series} span={span.short} />
          <Largest base={base} />
        </aside>
      </div>
    </DerivativesPage>
  );
}

function ByExchange({
  d,
  series,
  span,
}: {
  d: AssetDerivatives | undefined;
  series: Series[];
  span: string;
}) {
  if (!d) return <Skeleton className="h-52 w-full" />;
  const quotes = [...d.quotes].sort((a, b) => b.openInterest - a.openInterest);
  return (
    <section aria-label="By exchange">
      <h2 className="mb-3 flex min-h-8 items-center gap-1.5 text-base">
        By exchange
        <Hint label="What the columns mean">
          Open interest divided by a day's volume is the last column. Above 1, positions are being held. Well
          below 1, traders come and go.
        </Hint>
      </h2>
      <table className="num w-full text-sm">
        <thead className="text-ink-3 text-xs">
          <tr className="border-b">
            {['Exchange', 'Open', 'Share', span, '÷ volume'].map((h, i) => (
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
          {quotes.map((q) => {
            const points = series.find((s) => s.id === q.venue)?.points;
            const change = points?.length ? points.at(-1)!.value / points[0]!.value - 1 : null;
            return (
              <tr key={q.venue} className="border-b last:border-0">
                <th scope="row" className="py-2.5 text-left font-normal">
                  <VenueName venue={q.venue} />
                </th>
                <td className="py-2.5 pl-3 text-right font-medium">{formatUsd(q.openInterest)}</td>
                <td className="py-2.5 pl-3 text-right">
                  {formatPercent(q.openInterest / d.openInterest, { sign: false, digits: 0 })}
                </td>
                <td className="py-2.5 pl-3 text-right">
                  <Signed value={change} format={(v) => formatPercent(v, { digits: 1 })} />
                </td>
                <td className="py-2.5 pl-3 text-right text-ink-2">
                  {q.volume24h ? (q.openInterest / q.volume24h).toFixed(2) : '–'}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t">
            <th scope="row" className="py-2.5 text-left font-medium">
              Total
            </th>
            <td className="py-2.5 pl-3 text-right font-medium">{formatUsd(d.openInterest)}</td>
            <td />
            <td />
            <td className="py-2.5 pl-3 text-right text-ink-2">
              {Number.isFinite(d.oiToVolume) ? d.oiToVolume.toFixed(2) : '–'}
            </td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

function Largest({ base }: { base: string }) {
  const { rows } = useDerivatives();
  const universe = useUniverse().data?.data;
  const top = rows.slice(0, 12);
  if (!top.length) return null;
  return (
    <section className="mt-8" aria-label="Largest open interest">
      <h2 className="mb-2 text-base">Largest</h2>
      <BarList
        label="Largest open interest"
        items={top.map((r) => ({
          id: r.base,
          label: (
            <span className="flex items-center gap-2">
              <AssetIcon base={r.base} src={universe?.find((a) => a.base === r.base)?.imageUrl} size={18} />
              <span className={r.base === base ? 'font-semibold' : undefined}>{r.base}</span>
            </span>
          ),
          value: r.openInterest,
          text: formatUsd(r.openInterest),
          to: `/derivatives/open-interest?asset=${r.base}`,
        }))}
      />
    </section>
  );
}
