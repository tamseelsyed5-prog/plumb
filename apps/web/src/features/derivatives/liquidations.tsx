import {
  formatAgo,
  formatPercent,
  formatPrice,
  formatUsd,
  type Liquidation,
  type Timeframe,
  timeframeMs,
  VENUE_NAMES,
} from '@plumb/core';
import type { HistoryInterval } from '@plumb/feeds';
import { clsx } from 'clsx';
import { useMemo, useState } from 'react';
import { Balance } from '../../charts/bars.tsx';
import { ChartFrame } from '../../charts/frame.tsx';
import { LiquidationHeatmap } from '../../charts/liquidation-heatmap.tsx';
import { LiquidationMap, mapTable, useLiquidationMap } from '../../charts/liquidation-map.tsx';
import { TimeChart, timeTable } from '../../charts/time-chart.tsx';
import { useDesktop } from '../../lib/hooks.ts';
import {
  useBars,
  useLiquidationHistory,
  useLiquidations,
  useMainMarket,
  useOpenInterestHistory,
  useUniverse,
} from '../../lib/market.ts';
import { asOf, sumSeries } from '../../lib/series.ts';
import { useNow } from '../../lib/time.ts';
import { AssetIcon, VenueName } from '../../ui/asset.tsx';
import { Segmented, Select } from '../../ui/controls.tsx';
import { Async, Empty, Skeleton, TextSkeleton } from '../../ui/feedback.tsx';
import { Gate } from '../../ui/gate.tsx';
import { Section } from '../../ui/page.tsx';
import { Scroller } from '../../ui/scroller.tsx';
import { LAST_DAY, liquidationSeries, liquidationWindow, noLiquidations, type Range } from './figures.ts';
import { DerivativesPage, FuturesAssetPicker, RangePicker, useAsset } from './frame.tsx';

export default function Liquidations() {
  const { base, setBase } = useAsset();
  const [scope, setScope] = useState<'all' | 'asset'>('all');
  const only = scope === 'asset' ? base : null;
  const recent = useLiquidations();
  const now = useNow(10_000);
  const day = useLiquidationHistory(only, LAST_DAY.interval, LAST_DAY.limit);
  const total = liquidationWindow(day.data, 24, now);
  const largest = useMemo(
    () =>
      recent.reduce<Liquidation | null>(
        (best, l) => ((!only || l.base === only) && (!best || l.notional > best.notional) ? l : best),
        null,
      ),
    [recent, only],
  );
  return (
    <DerivativesPage
      title="Liquidations"
      heading={
        total ? (
          <>
            {formatUsd(total.total)} {only && `of ${only} `}liquidated {total.words}
          </>
        ) : (
          <TextSkeleton lines={2} />
        )
      }
      lead={
        total ? (
          <>
            {total.total > 0 &&
              `${formatPercent(total.longShare, { sign: false, digits: 0 })} of it came from longs. `}
            {largest &&
              `The largest seen lately was a ${formatUsd(largest.notional)} ${largest.base} ${largest.side} on ${VENUE_NAMES[largest.venue]}, ${formatAgo(largest.time, now).replace(/^now$/, 'just now')}.`}
          </>
        ) : (
          <TextSkeleton lines={2} />
        )
      }
      actions={
        <>
          <Segmented
            label="Markets"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'all', label: 'All assets' },
              { value: 'asset', label: `Only ${base}` },
            ]}
          />
          <FuturesAssetPicker value={base} onChange={setBase} />
        </>
      }
    >
      <Windows query={day} now={now} />
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <History only={only} />
        <Live only={only} items={recent} now={now} />
      </div>
      <Section>
        <Levels base={base} />
      </Section>
    </DerivativesPage>
  );
}

/** The same figure over four periods, so a burst stands out from an ordinary day. */
function Windows({ query, now }: { query: ReturnType<typeof useLiquidationHistory>; now: number }) {
  return (
    <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-y py-3.5 lg:grid-cols-4">
      {[1, 4, 12, 24].map((h) => {
        const w = liquidationWindow(query.data, h, now);
        return (
          <div key={h} className="min-w-0">
            <dt className="text-ink-3 text-xs">
              Last {h === 1 ? 'hour' : `${h} hours`}
              {w?.note && `, ${w.note}`}
            </dt>
            <dd>
              <span className="num mt-0.5 mb-2 block font-semibold text-lg">
                {w ? formatUsd(w.total) : '–'}
              </span>
              {w && w.total > 0 ? (
                <Balance up={1 - w.longShare} upLabel="shorts" downLabel="longs" />
              ) : (
                <span className="block h-7.5 text-ink-3 text-sm">{w ? 'None' : ''}</span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

const STEPS: Record<Range, { interval: HistoryInterval; limit: number; title: string }> = {
  '24h': { interval: '1h', limit: 24, title: 'By hour' },
  '7d': { interval: '4h', limit: 42, title: 'By four hours' },
  '30d': { interval: '1d', limit: 30, title: 'By day' },
};

function History({ only }: { only: string | null }) {
  const [range, setRange] = useState<Range>('24h');
  const { interval, limit, title } = STEPS[range];
  const query = useLiquidationHistory(only, interval, limit);
  const wide = useDesktop();
  const series = useMemo(
    () => liquidationSeries(query.data, timeframeMs(interval), limit),
    [query.data, interval, limit],
  );
  return (
    <ChartFrame
      title={title}
      hint="Exchanges close a position when its margin runs out. Shorts are liquidated when the price rises, which adds buying. Longs are liquidated when it falls, which adds selling."
      legend={series.map((s) => ({ label: s.label, color: s.color }))}
      controls={<RangePicker value={range} onChange={setRange} />}
      source={query.data}
      table={timeTable(series, formatUsd)}
    >
      <Async
        query={query}
        what="liquidations"
        skeleton={<Skeleton className="h-80 w-full" />}
        empty={noLiquidations}
      >
        {() => (
          <TimeChart
            series={series}
            shape="mirror"
            height={wide ? 330 : 250}
            format={formatUsd}
            label="Liquidations, shorts above the line and longs below"
            missing="Not recorded"
            showTotal
          />
        )}
      </Async>
    </ChartFrame>
  );
}

const SIZES = [0, 10_000, 50_000, 100_000, 500_000, 1_000_000];
const SHOWN = 100;

function Live({ only, items, now }: { only: string | null; items: readonly Liquidation[]; now: number }) {
  const [min, setMin] = useState(0);
  const universe = useUniverse().data?.data;
  const images = useMemo(() => new Map(universe?.map((a) => [a.base, a.imageUrl])), [universe]);
  const shown = useMemo(
    () => items.filter((l) => (!only || l.base === only) && l.notional >= min).slice(0, SHOWN),
    [items, only, min],
  );
  // Bars share one scale, and one very large position should not flatten all the others.
  const scale = Math.sqrt(Math.max(...shown.map((l) => l.notional), 1));
  return (
    <section aria-label="As they happen" className="flex min-w-0 flex-col">
      <header className="mb-1 flex min-h-8 items-center justify-between">
        <h2 className="text-base">As they happen</h2>
        <Select
          compact
          aria-label="Smallest to show"
          value={min}
          onChange={(e) => setMin(Number(e.target.value))}
        >
          {SIZES.map((s) => (
            <option key={s} value={s}>
              {s ? `From ${formatUsd(s)}` : 'Any size'}
            </option>
          ))}
        </Select>
      </header>
      <Scroller label="Latest liquidations" className="h-96 border-y">
        <ul className="num text-sm">
          {shown.map((l) => (
            <li
              key={l.id}
              className="relative grid h-9.5 grid-cols-[1fr_auto_5.5rem_3.5rem] items-center gap-2 border-b last:border-0"
            >
              <span
                aria-hidden="true"
                className={clsx(
                  'absolute inset-y-0 left-0',
                  l.side === 'long' ? 'bg-down-wash' : 'bg-up-wash',
                )}
                style={{ width: `${(Math.sqrt(l.notional) / scale) * 100}%` }}
              />
              <span className="relative flex min-w-0 items-center gap-2 pl-1.5">
                <AssetIcon base={l.base} src={images.get(l.base)} size={18} />
                <span className="truncate font-medium">{l.base}</span>
                <span className={l.side === 'long' ? 'text-down' : 'text-up'}>
                  {l.side === 'long' ? 'Long' : 'Short'}
                </span>
              </span>
              <span className="relative text-ink-2 text-xs">
                <VenueName venue={l.venue} />
              </span>
              <span className="relative text-right font-medium" title={`At ${formatPrice(l.price)}`}>
                {formatUsd(l.notional)}
              </span>
              <span className="relative whitespace-nowrap pr-1 text-right text-ink-2 text-xs">
                {formatAgo(l.time, now)}
              </span>
            </li>
          ))}
          {!shown.length && (
            <li>
              <Empty title={min ? `None from ${formatUsd(min)} yet` : 'None yet'} className="py-16">
                Liquidations appear here as exchanges report them.
              </Empty>
            </li>
          )}
        </ul>
      </Scroller>
    </section>
  );
}

type Lookback = '1d' | '3d' | '7d' | '30d';
const LOOKBACKS: Record<
  Lookback,
  { label: string; words: string; tf: Extract<Timeframe, HistoryInterval>; limit: number }
> = {
  '1d': { label: '1D', words: '1 day', tf: '5m', limit: 288 },
  '3d': { label: '3D', words: '3 days', tf: '15m', limit: 288 },
  '7d': { label: '7D', words: '7 days', tf: '1h', limit: 168 },
  '30d': { label: '30D', words: '30 days', tf: '4h', limit: 180 },
};

function Levels({ base }: { base: string }) {
  return (
    <Gate feature="chart.liquidation-levels">
      <LevelsView base={base} />
    </Gate>
  );
}

function LevelsView({ base }: { base: string }) {
  const [back, setBack] = useState<Lookback>('3d');
  const [view, setView] = useState<'heatmap' | 'map'>('heatmap');
  const { tf, limit } = LOOKBACKS[back];
  const key = useMainMarket(base)?.key ?? null;
  const bars = useBars(key, tf, limit);
  const history = useOpenInterestHistory(base, tf, limit);
  const wide = useDesktop();
  const oi = useMemo(() => {
    const total = sumSeries((history.data ?? []).map((v) => v.points));
    return bars.data && total.length > 1
      ? asOf(
          total,
          bars.data.map((b) => b.time),
          timeframeMs(tf),
        )
      : null;
  }, [bars.data, history.data, tf]);
  const map = useLiquidationMap(bars.data, oi);
  return (
    <ChartFrame
      title={`Where ${base} positions would be liquidated`}
      hint={
        <>
          Exchanges do not publish this, so it is an estimate. New positions are read from open interest, or
          from volume where there is none, entered at the prices traded at the time and spread over leverage
          from 5× to 100×. A level disappears once the price has traded through it.
        </>
      }
      controls={
        <>
          <Segmented
            size="sm"
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: 'heatmap', label: 'Over time' },
              { value: 'map', label: 'Now' },
            ]}
          />
          <Segmented
            size="sm"
            label="Positions opened in the last"
            value={back}
            onChange={setBack}
            options={(Object.keys(LOOKBACKS) as Lookback[]).map((v) => ({
              value: v,
              label: LOOKBACKS[v].label,
              title: LOOKBACKS[v].words,
            }))}
          />
        </>
      }
      table={map ? mapTable(map) : undefined}
    >
      {map && <Clusters map={map} base={base} />}
      <Async
        query={bars}
        what="price history"
        skeleton={<Skeleton className="h-105 w-full" />}
        empty={{
          when: (b) => b.length < 10,
          title: 'Not enough history',
          detail: `${base} has not traded long enough for this period.`,
        }}
      >
        {(b) =>
          view === 'heatmap' ? (
            <LiquidationHeatmap
              bars={b}
              openInterest={oi}
              height={wide ? 460 : 340}
              label={`Estimated ${base} liquidation levels`}
            />
          ) : map ? (
            <LiquidationMap map={map} height={wide ? 380 : 280} />
          ) : (
            <Empty title="No open levels left">Every level from this period has been traded through.</Empty>
          )
        }
      </Async>
    </ChartFrame>
  );
}

/** Says where the largest build-ups are, for those who would rather read than decode a heatmap. */
function Clusters({ map, base }: { map: NonNullable<ReturnType<typeof useLiquidationMap>>; base: string }) {
  const best = (side: 'long' | 'short') => {
    const rows = map.rows.filter((r) => r.side === side);
    let top: { price: number; total: number } | null = null;
    // Neighbouring rows belong to the same build-up.
    for (let i = 0; i < rows.length; i++) {
      const total = (rows[i - 1]?.total ?? 0) + rows[i]!.total + (rows[i + 1]?.total ?? 0);
      if (!top || total > top.total) top = { price: rows[i]!.price, total };
    }
    return top;
  };
  const [above, below] = [best('short'), best('long')];
  const at = (x: { price: number; total: number }) =>
    `${formatPrice(x.price)} (${formatPercent(x.price / map.price - 1, { digits: 1 })})`;
  if (!above && !below) return null;
  return (
    <p className="num mb-4 max-w-[80ch] text-ink-2 text-sm">
      {above && `The largest build-up of ${base} shorts is near ${at(above)}. `}
      {below && `The largest build-up of longs is near ${at(below)}.`}
    </p>
  );
}
