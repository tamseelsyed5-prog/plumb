import {
  type AssetDerivatives,
  derivativesTotals,
  formatPercent,
  formatUsd,
  HOUR,
  type MarketRow,
  PERP_VENUES,
  sortRows,
  VENUE_NAMES,
} from '@plumb/core';
import { type ReactNode, useMemo } from 'react';
import { Link } from 'react-router';
import { type BarItem, BarList, SplitBar } from '../../charts/bars.tsx';
import { ChartFrame } from '../../charts/frame.tsx';
import { TimeChart, timeTable } from '../../charts/time-chart.tsx';
import {
  useDerivatives,
  useLiquidationHistory,
  useLiquidations,
  useLongShortHistory,
  useRows,
} from '../../lib/market.ts';
import { AssetIcon, venueColor } from '../../ui/asset.tsx';
import { Async, Skeleton, TextSkeleton } from '../../ui/feedback.tsx';
import { Signed, Stat } from '../../ui/figure.tsx';
import { Hint } from '../../ui/overlay.tsx';
import { Section } from '../../ui/page.tsx';
import {
  formatApr,
  formatRate,
  LAST_DAY,
  LIQUID,
  liquidationSeries,
  liquidationWindow,
  noLiquidations,
  yearly,
} from './figures.ts';
import { DerivativesPage } from './frame.tsx';

export default function Overview() {
  const { rows: all, quotes } = useDerivatives();
  const ready = all.length > 0;
  const { rows } = useRows(5_000);
  const totals = useMemo(() => derivativesTotals(all), [all]);
  const history = useLiquidationHistory(null, LAST_DAY.interval, LAST_DAY.limit);
  const liq = liquidationWindow(history.data, 24);
  const venues = useMemo(
    () =>
      PERP_VENUES.map((v) => {
        const own = quotes.filter((q) => q.venue === v);
        const sum = (k: 'openInterest' | 'volume24h') => own.reduce((s, q) => s + (q[k] || 0), 0);
        return {
          venue: v,
          openInterest: sum('openInterest'),
          volume24h: sum('volume24h'),
          markets: own.length,
        };
      }).filter((v) => v.markets),
    [quotes],
  );
  const apr = yearly(totals.funding8h);
  return (
    <DerivativesPage
      title="Derivatives"
      heading={
        !ready ? (
          <TextSkeleton lines={2} />
        ) : Math.abs(apr) < 0.005 ? (
          'Neither side is paying to stay in'
        ) : (
          <>
            {apr > 0 ? 'Longs' : 'Shorts'} are paying{' '}
            <Signed value={apr} format={() => formatPercent(Math.abs(apr), { sign: false, digits: 1 })} /> a
            year
          </>
        )
      }
      lead={
        ready ? (
          <>
            {formatUsd(totals.openInterest)} is open in perpetuals on{' '}
            {venues.length === 1 ? VENUE_NAMES[venues[0]!.venue] : `${venues.length} exchanges`}.
            {liq && liq.total > 0 && (
              <>
                {' '}
                {formatUsd(liq.total)} was liquidated {liq.words},{' '}
                {formatPercent(liq.longShare, { sign: false, digits: 0 })} of it from longs.
              </>
            )}
          </>
        ) : (
          <TextSkeleton lines={2} />
        )
      }
    >
      <Totals rows={rows} totals={ready ? totals : null} liquidated={liq} />
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <LiquidationBars query={history} />
        <section aria-label="By exchange" className="min-w-0">
          <h2 className="mb-3 flex min-h-8 items-center text-base">Open interest by exchange</h2>
          {ready ? (
            <SplitBar
              label="Open interest by exchange"
              parts={venues.map((v) => ({
                id: v.venue,
                label: VENUE_NAMES[v.venue],
                value: v.openInterest,
                color: venueColor(v.venue),
                text: formatUsd(v.openInterest),
              }))}
            />
          ) : (
            <Skeleton className="h-28 w-full" />
          )}
          <h2 className="mt-6 mb-3 text-base">Volume by exchange, 24 hours</h2>
          {ready ? (
            <SplitBar
              label="Volume by exchange"
              parts={venues.map((v) => ({
                id: v.venue,
                label: VENUE_NAMES[v.venue],
                value: v.volume24h,
                color: venueColor(v.venue),
                text: formatUsd(v.volume24h),
              }))}
            />
          ) : (
            <Skeleton className="h-28 w-full" />
          )}
        </section>
      </div>
      <Section>
        <Rankings all={all} rows={rows} />
      </Section>
      <p className="mt-6 text-sm">
        <Link
          to="/?type=all&sort=-openInterest&view=derivatives"
          className="font-medium underline-offset-2 hoverable:hover:underline"
        >
          All futures markets as a table
        </Link>
        <span className="text-ink-2">, with filters and your watchlists.</span>
      </p>
    </DerivativesPage>
  );
}

function Totals({
  rows,
  totals,
  liquidated,
}: {
  rows: MarketRow[] | undefined;
  totals: { openInterest: number; volume24h: number; funding8h: number } | null;
  liquidated: ReturnType<typeof liquidationWindow>;
}) {
  const longs = useLongShortHistory('BTC', '1h', 24).data;
  const share = useMemo(() => {
    const last = (longs ?? []).flatMap((v) => v.points.at(-1)?.long ?? []);
    return last.length ? last.reduce((a, b) => a + b, 0) / last.length : null;
  }, [longs]);
  const cap = useMemo(() => rows?.reduce((s, r) => s + (r.openInterest ? (r.marketCap ?? 0) : 0), 0), [rows]);
  const crypto = useMemo(
    () => rows?.reduce((s, r) => s + (r.marketCap ? (r.openInterest ?? 0) : 0), 0),
    [rows],
  );
  return (
    <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-y py-3 sm:grid-cols-3 xl:grid-cols-6">
      <Stat label="Open interest" value={formatUsd(totals?.openInterest)} />
      <Stat label="Volume, 24 hours" value={formatUsd(totals?.volume24h)} />
      <Stat label="Funding, 8 hours" value={<Signed value={totals?.funding8h} format={formatRate} />} />
      <Stat
        label={liquidated && !liquidated.whole ? `Liquidated ${liquidated.words}` : 'Liquidated, 24 hours'}
        value={formatUsd(liquidated?.total)}
      />
      <Stat
        label="Open interest to market cap"
        value={cap && crypto ? formatPercent(crypto / cap, { sign: false }) : '–'}
      />
      <Stat
        label="BTC accounts that are long"
        value={share === null ? '–' : formatPercent(share, { sign: false, digits: 1 })}
      />
    </dl>
  );
}

function LiquidationBars({ query }: { query: ReturnType<typeof useLiquidationHistory> }) {
  const series = useMemo(() => liquidationSeries(query.data, HOUR, 24), [query.data]);
  return (
    <ChartFrame
      title="Liquidations by hour"
      hint="Positions that exchanges closed because their margin ran out. Shorts are liquidated when the price rises and longs when it falls."
      legend={series.map((s) => ({ label: s.label, color: s.color }))}
      source={query.data}
      table={timeTable(series, formatUsd)}
      controls={
        <Link
          to="/derivatives/liquidations"
          className="text-ink-2 text-sm underline-offset-2 hoverable:hover:underline"
        >
          More detail
        </Link>
      }
    >
      <Async
        query={query}
        what="liquidations"
        skeleton={<Skeleton className="h-60 w-full" />}
        empty={noLiquidations}
      >
        {() => (
          <TimeChart
            series={series}
            shape="mirror"
            height={240}
            format={formatUsd}
            label="Liquidations by hour, shorts above the line and longs below"
            missing="Not recorded"
            showTotal
          />
        )}
      </Async>
    </ChartFrame>
  );
}

const TOP = 7;

/** Where leverage has gone to extremes. Each list opens the page that explains it. */
function Rankings({ all, rows }: { all: AssetDerivatives[]; rows: MarketRow[] | undefined }) {
  const recent = useLiquidations();
  const name = (base: string) => (
    <span className="flex items-center gap-2">
      <AssetIcon base={base} src={rows?.find((r) => r.base === base)?.imageUrl} size={18} />
      <span className="truncate">{base}</span>
    </span>
  );
  const funded = useMemo(
    () =>
      all
        .filter((r) => r.openInterest >= LIQUID && Number.isFinite(r.funding8h))
        .sort((a, b) => b.funding8h - a.funding8h),
    [all],
  );
  const crowded = useMemo(
    () =>
      sortRows(
        (rows ?? []).filter((r) => (r.oiToCap ?? 0) > 0 && (r.openInterest ?? 0) >= LIQUID),
        'oiToCap',
        'desc',
      ).slice(0, TOP),
    [rows],
  );
  const hit = useMemo(() => {
    const by = new Map<string, { long: number; short: number }>();
    for (const l of recent) {
      const x = by.get(l.base) ?? { long: 0, short: 0 };
      x[l.side] += l.notional;
      by.set(l.base, x);
    }
    return [...by]
      .map(([base, x]) => ({ base, ...x, total: x.long + x.short }))
      .sort((a, b) => b.total - a.total)
      .slice(0, TOP);
  }, [recent]);
  const funding = (list: AssetDerivatives[]): BarItem[] =>
    list.map((r) => ({
      id: r.base,
      label: name(r.base),
      value: r.funding8h,
      text: formatApr(yearly(r.funding8h)),
      color: r.funding8h < 0 ? 'var(--down)' : 'var(--up)',
      to: `/derivatives/funding?asset=${r.base}`,
    }));
  const lowest = funded.slice(-TOP).reverse();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-8 sm:grid-cols-2 xl:grid-cols-4">
      <Ranking
        title="Highest funding"
        hint="What longs pay shorts to stay in, as a yearly rate. A high rate means longs are crowded."
        items={funding(funded.slice(0, TOP))}
        ready={funded.length > 0}
      />
      <Ranking
        title="Lowest funding"
        hint="Below zero, shorts pay longs. The lower the rate, the more crowded the shorts."
        items={funding(lowest)}
        ready={funded.length > 0}
      />
      <Ranking
        title="Most leverage for their size"
        hint="Open interest as a share of market cap. Prices of these assets are driven by futures more than by people buying the coin."
        items={crowded.map((r) => ({
          id: r.base,
          label: name(r.base),
          value: r.oiToCap!,
          text: formatPercent(r.oiToCap, { sign: false, digits: 1 }),
          to: `/derivatives/open-interest?asset=${r.base}`,
        }))}
        ready={crowded.length > 0}
      />
      <Ranking
        title="Being liquidated now"
        hint={`Totals over the last ${recent.length || ''} liquidations received.`}
        items={hit.map((h) => ({
          id: h.base,
          label: name(h.base),
          value: h.total,
          text: formatUsd(h.total),
          color: h.long > h.short ? 'var(--down)' : 'var(--up)',
          to: `/derivatives/liquidations?asset=${h.base}`,
        }))}
        ready={hit.length > 0}
        waiting="Nothing yet. Liquidations appear here as exchanges report them."
      />
    </div>
  );
}

function Ranking({
  title,
  hint,
  items,
  ready,
  waiting,
}: {
  title: string;
  hint: ReactNode;
  items: BarItem[];
  ready: boolean;
  waiting?: string;
}) {
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="mb-2 flex items-center gap-1.5 text-base">
        {title}
        <Hint label={title}>{hint}</Hint>
      </h2>
      {ready ? (
        <BarList items={items} label={title} />
      ) : waiting ? (
        <p className="py-6 text-ink-2 text-sm">{waiting}</p>
      ) : (
        <Skeleton className="h-56 w-full" />
      )}
    </section>
  );
}
