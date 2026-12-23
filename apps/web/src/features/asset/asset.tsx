import {
  type AssetDerivatives,
  type AssetProfile,
  type Bar,
  buildRow,
  formatAgo,
  formatCompact,
  formatFunding,
  formatLevel,
  formatMoney,
  formatPercent,
  formatPrice,
  formatQuantity,
  formatUsd,
  formatUsdPrice,
  type Instrument,
  type MarketRow,
  sma,
  type Timeframe,
  VENUE_NAMES,
} from '@plumb/core';
import { Bell, ChartCandlestick } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { SplitBar } from '../../charts/bars.tsx';
import { ChartFrame, Provenance } from '../../charts/frame.tsx';
import { Sparkline } from '../../charts/sparkline.tsx';
import { TimeChart, timeTable } from '../../charts/time-chart.tsx';
import { useDesktop } from '../../lib/hooks.ts';
import {
  mainMarket,
  useAssetTechnicals,
  useBars,
  useDerivatives,
  useMarketIndex,
  useOpenInterestHistory,
  useRows,
  useUniverse,
  withTick,
} from '../../lib/market.ts';
import { useHolding } from '../../lib/portfolio.ts';
import { ticks, useTick } from '../../lib/ticks.ts';
import { formatTime, useNow } from '../../lib/time.ts';
import { AssetIcon, StarButton, VenueName, venueColor } from '../../ui/asset.tsx';
import { Button, ButtonLink } from '../../ui/button.tsx';
import { Segmented } from '../../ui/controls.tsx';
import { Async, Badge, Empty, Failed, Skeleton } from '../../ui/feedback.tsx';
import { LiveChange, LivePrice, Signed, Stat } from '../../ui/figure.tsx';
import { Page } from '../../ui/page.tsx';
import { AlertDialog } from '../alerts/dialog.tsx';
import { payer } from '../derivatives/figures.ts';

export default function Asset() {
  const base = useParams().base?.toUpperCase() ?? '';
  const universe = useUniverse();
  const profile = universe.data?.data.find((a) => a.base === base);
  if (!universe.data)
    return universe.error ? (
      <Failed
        what={base}
        error={universe.error}
        retry={() => void universe.refetch()}
        className="min-h-[60dvh]"
      />
    ) : (
      <AssetSkeleton />
    );
  if (!profile)
    return (
      <Empty
        as="h1"
        title={`${base} is not listed here`}
        className="min-h-[60dvh]"
        action={<ButtonLink to="/">All markets</ButtonLink>}
      >
        It may trade under another ticker. Search with Ctrl K, or the magnifier on a phone.
      </Empty>
    );
  return <AssetView key={base} profile={profile} via={universe.data.via} asOf={universe.data.asOf} />;
}

const PERFORMANCE: { key: keyof MarketRow; label: string }[] = [
  { key: 'change1h', label: '1 hour' },
  { key: 'change24h', label: '24 hours' },
  { key: 'change7d', label: '7 days' },
  { key: 'change30d', label: '30 days' },
  { key: 'change90d', label: '90 days' },
  { key: 'change1y', label: '1 year' },
];

function AssetView({ profile, via, asOf }: { profile: AssetProfile; via: string; asOf: number }) {
  const { base } = profile;
  const tick = useTick(base);
  const { byBase } = useDerivatives();
  const technicals = useAssetTechnicals(base);
  const d = byBase.get(base);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tick is read from the store inside `withTick`.
  const row = useMemo(() => withTick(buildRow(profile, d, technicals)), [profile, d, technicals, tick]);
  const [alerting, setAlerting] = useState(false);
  const index = useMarketIndex();
  const markets = index?.byBase.get(base) ?? [];
  const market = mainMarket(index, base);
  return (
    <Page
      title={`${base} ${formatPrice(tick?.price ?? profile.price)}`}
      heading={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <AssetIcon base={base} src={profile.imageUrl} size={34} />
          {profile.name}
          <span className="font-medium text-ink-3 text-lg">{base}</span>
          {profile.rank !== null && <Badge>#{profile.rank}</Badge>}
          <StarButton base={base} />
        </span>
      }
      lead={
        <p className="num mt-2 flex items-baseline gap-3">
          <span className="font-semibold text-3xl text-ink">
            $<LivePrice base={base} fallback={profile.price} />
          </span>
          <LiveChange base={base} fallback={profile.change24h} className="font-medium text-lg" />
          <span className="text-ink-3 text-sm">24 hours</span>
        </p>
      }
      actions={
        <>
          <Button onClick={() => setAlerting(true)}>
            <Bell size={15} />
            Alert
          </Button>
          <ButtonLink to={`/chart/${base}`} variant="primary">
            <ChartCandlestick size={15} />
            Open chart
          </ButtonLink>
        </>
      }
    >
      <dl className="mt-4 grid grid-cols-3 border-y sm:grid-cols-6">
        {PERFORMANCE.map((p) => (
          <div key={p.key} className="border-line py-2.5 pr-2 max-sm:nth-[n+4]:border-t">
            <dt className="text-ink-3 text-xs">{p.label}</dt>
            <dd className="num font-medium">
              <Signed value={row[p.key] as number | null} />
            </dd>
          </div>
        ))}
      </dl>
      <Owned base={base} />
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          <PriceChart base={base} market={market} />
          {d ? (
            <Leverage d={d} row={row} />
          ) : (
            (market === undefined || market?.kind === 'perp') && <Later title="Futures" />
          )}
          {!index || index.patient ? (
            <Later title="Where it trades" />
          ) : (
            <Venues markets={markets} base={base} d={d} />
          )}
        </div>
        <aside className="min-w-0">
          <Facts row={row} profile={profile} />
          <Technicals row={row} base={base} market={market} />
          <Related profile={profile} />
          <Provenance via={via} asOf={asOf} />
        </aside>
      </div>
      <AlertDialog open={alerting} onOpenChange={setAlerting} base={base} />
    </Page>
  );
}

function Owned({ base }: { base: string }) {
  useTick(base);
  const h = useHolding(base);
  if (!h || h.value === null || h.unrealized === null) return null;
  return (
    <p className="num mt-4 text-ink-2">
      You own{' '}
      <span className="font-medium text-ink">
        {formatQuantity(h.quantity)} {base}
      </span>{' '}
      worth <span className="font-medium text-ink">{formatMoney(h.value)}</span>.{' '}
      {h.unrealized < 0 ? 'Down' : 'Up'}{' '}
      <Signed value={h.unrealized} format={(v) => formatMoney(Math.abs(v ?? 0))} className="font-medium" />
      {h.unrealizedPct !== null && ` (${formatPercent(h.unrealizedPct)})`} from an average cost of{' '}
      {formatUsdPrice(h.averageCost)}.{' '}
      <Link to="/portfolio" className="text-ink underline decoration-line-strong underline-offset-3">
        {h.portfolio}
      </Link>
    </p>
  );
}

type Range = '1d' | '7d' | '30d' | '90d' | '1y' | 'all';
const RANGES: Record<Range, { label: string; tf: Timeframe; limit: number }> = {
  '1d': { label: '1D', tf: '5m', limit: 288 },
  '7d': { label: '7D', tf: '1h', limit: 168 },
  '30d': { label: '30D', tf: '4h', limit: 180 },
  '90d': { label: '90D', tf: '1d', limit: 90 },
  '1y': { label: '1Y', tf: '1d', limit: 365 },
  all: { label: 'Max', tf: '1w', limit: 500 },
};

/** Undefined while it is not known, null when no exchange trades the asset. */
type MainMarket = Instrument | null | undefined;

function PriceChart({ base, market }: { base: string; market: MainMarket }) {
  const [range, setRange] = useState<Range>('30d');
  const { tf, limit } = RANGES[range];
  // The market that also sets the asset's price, so the last point of the chart agrees with the figure above it.
  const key = market?.key ?? null;
  const bars = useBars(key, tf, limit);
  const wide = useDesktop();
  const series = useMemo(() => {
    const b = bars.data ?? [];
    const up = (b.at(-1)?.close ?? 0) >= (b[0]?.open ?? 0);
    return [
      {
        id: 'price',
        label: 'Close',
        color: up ? 'var(--up)' : 'var(--down)',
        points: b.map((x) => ({ time: x.time, value: x.close })),
      },
    ];
  }, [bars.data]);
  return (
    <ChartFrame
      title="Price"
      controls={
        <Segmented
          size="sm"
          label="Range"
          value={range}
          onChange={setRange}
          options={Object.entries(RANGES).map(([value, r]) => ({ value: value as Range, label: r.label }))}
        />
      }
      table={timeTable(series, formatPrice)}
    >
      <Async
        query={bars}
        what="price history"
        skeleton={<Skeleton className="h-72 w-full" />}
        empty={{ when: (b) => b.length < 2, title: 'No history for this range' }}
      >
        {() => (
          <TimeChart
            series={series}
            shape="area"
            height={wide ? 300 : 240}
            format={formatUsdPrice}
            axisFormat={formatLevel}
            label={`${base} price`}
          />
        )}
      </Async>
    </ChartFrame>
  );
}

const PAYING = { longs: 'Longs pay shorts', shorts: 'Shorts pay longs', nobody: 'Nobody pays' };

function Leverage({ d, row }: { d: AssetDerivatives; row: MarketRow }) {
  const history = useOpenInterestHistory(d.base, '4h', 90);
  const series = useMemo(
    () =>
      (history.data ?? [])
        .filter((v) => v.points.length > 1)
        .map((v) => ({
          id: v.venue,
          label: VENUE_NAMES[v.venue],
          points: v.points,
          color: venueColor(v.venue),
        })),
    [history.data],
  );
  const change = useMemo(() => {
    let now = 0;
    let before = 0;
    for (const s of series) {
      now += s.points.at(-1)?.value ?? 0;
      before += s.points.at(-7)?.value ?? 0;
    }
    return before ? now / before - 1 : null;
  }, [series]);
  return (
    <section className="mt-8 border-t pt-5" aria-label="Futures">
      <header className="mb-3 flex items-center justify-between">
        <h2 className="text-base">Futures</h2>
        <Link
          to={`/derivatives/open-interest?asset=${d.base}`}
          className="text-ink-2 text-sm underline-offset-2 hoverable:hover:underline"
        >
          More detail
        </Link>
      </header>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat
          label="Open interest"
          value={formatUsd(d.openInterest)}
          note={change !== null && <>{formatPercent(change)} in 24h</>}
        />
        <Stat
          label="Funding, 8 hours"
          value={<Signed value={d.funding8h} format={formatFunding} />}
          note={PAYING[payer(d.funding8h)]}
        />
        <Stat label="Volume, 24 hours" value={formatUsd(d.volume24h)} />
        <Stat
          label="Share of market cap"
          value={row.oiToCap === null ? '–' : formatPercent(row.oiToCap, { sign: false })}
          note="Open interest"
        />
      </dl>
      <div className="mt-5">
        <SplitBar
          label="Open interest by exchange"
          parts={d.quotes.map((q) => ({
            id: q.venue,
            label: VENUE_NAMES[q.venue],
            value: q.openInterest,
            color: venueColor(q.venue),
            text: formatUsd(q.openInterest),
          }))}
        />
      </div>
    </section>
  );
}

/** Keeps the place of a section whose figures are on their way. */
function Later({ title }: { title: string }) {
  return (
    <section className="mt-8 border-t pt-5" aria-busy="true">
      <h2 className="mb-3 text-base">{title}</h2>
      <Skeleton className="h-50 w-full" />
    </section>
  );
}

function Venues({
  markets,
  base,
  d,
}: {
  markets: Instrument[];
  base: string;
  d: AssetDerivatives | undefined;
}) {
  if (!markets.length) return null;
  return (
    <section className="mt-8 border-t pt-5" aria-label="Markets">
      <h2 className="mb-2 text-base">Where it trades</h2>
      <ul className="num text-sm">
        {markets.map((m) => (
          <li key={m.key} className="border-b last:border-0">
            <Link to={`/chart/${base}?market=${m.key}`} className="row-lit flex h-10 items-center gap-3">
              <span className="w-28 shrink-0">
                <VenueName venue={m.venue} />
              </span>
              <span className="min-w-0 truncate">{m.symbol}</span>
              <Badge>{m.kind === 'perp' ? 'Perpetual' : 'Spot'}</Badge>
              <span className="ml-auto flex gap-5 text-right">
                {m.kind === 'perp' && <VenueQuote d={d} venue={m.venue} />}
              </span>
              <ChartCandlestick size={15} className="shrink-0 text-ink-3" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function VenueQuote({ d, venue }: { d: AssetDerivatives | undefined; venue: Instrument['venue'] }) {
  const q = d?.quotes.find((x) => x.venue === venue);
  if (!q) return null;
  return (
    <>
      <span className="w-32 text-ink-3 max-md:hidden">{formatUsd(q.volume24h)} volume</span>
      <span className="w-20">{formatPrice(q.markPrice)}</span>
    </>
  );
}

function Facts({ row, profile }: { row: MarketRow; profile: AssetProfile }) {
  const now = useNow(60_000);
  const t = useTick(profile.base);
  const facts: [string, React.ReactNode][] = [
    [
      'Market cap',
      row.marketCap === null ? null : `${formatUsd(row.marketCap)}${profile.estimated ? ' (estimate)' : ''}`,
    ],
    ['Fully diluted value', row.fullyDilutedValue && formatUsd(row.fullyDilutedValue)],
    ['Volume, 24 hours', formatUsd(row.volume24h)],
    ['Volume to market cap', row.volumeToCap !== null && formatPercent(row.volumeToCap, { sign: false })],
    ['Range, 24 hours', t && `${formatPrice(t.low24h)} to ${formatPrice(t.high24h)}`],
    [
      'Circulating supply',
      row.circulatingSupply !== null && `${formatCompact(row.circulatingSupply)} ${profile.base}`,
    ],
    ['Maximum supply', profile.maxSupply !== null && `${formatCompact(profile.maxSupply)} ${profile.base}`],
    [
      'Supply issued',
      row.supplyIssued !== null && formatPercent(row.supplyIssued, { sign: false, digits: 1 }),
    ],
    [
      'All-time high',
      profile.allTimeHigh !== null && (
        <>
          {formatUsdPrice(profile.allTimeHigh)}{' '}
          <span className="text-ink-3">{formatPercent(row.fromHigh, { digits: 0 })}</span>
          {profile.allTimeHighTime && (
            <span className="block text-ink-3 text-xs">
              {formatTime(profile.allTimeHighTime, 'date')}, {formatAgo(profile.allTimeHighTime, now)}
            </span>
          )}
        </>
      ),
    ],
  ];
  return (
    <section aria-label="Key figures">
      <h2 className="mb-2 text-base">Key figures</h2>
      <dl className="num text-sm">
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 border-b py-2">
              <dt className="text-ink-2">{k}</dt>
              <dd className="text-right font-medium">{v}</dd>
            </div>
          ))}
      </dl>
      {profile.sectors.length > 0 && (
        <p className="mt-3 flex flex-wrap gap-1.5">
          {profile.sectors.map((s) => (
            <Link
              key={s}
              to={`/?${profile.assetClass === 'crypto' ? '' : 'type=other&'}sector=${encodeURIComponent(s)}`}
              className="rounded-sm bg-s2 px-2 py-0.5 text-ink-2 text-xs hoverable:hover:text-ink"
            >
              {s}
            </Link>
          ))}
        </p>
      )}
    </section>
  );
}

const rsiWord = (v: number) =>
  v >= 70 ? 'Overbought' : v <= 30 ? 'Oversold' : v >= 60 ? 'Strong' : v <= 40 ? 'Weak' : 'Neutral';

function Technicals({ row, base, market }: { row: MarketRow; base: string; market: MainMarket }) {
  const key = market?.key ?? null;
  const daily = useBars(key, '1d', 260).data;
  const price = ticks.get(base)?.price ?? row.price;
  const averages = useMemo(() => {
    const closes = (daily ?? []).map((b: Bar) => b.close);
    return ([20, 50, 200] as const).map((n) => ({
      n,
      value: closes.length >= n ? (sma(closes, n).at(-1) ?? null) : null,
    }));
  }, [daily]);
  const rows: { label: string; value: number | null; note: string }[] = [
    ...(['rsi1h', 'rsi4h', 'rsi1d'] as const).map((k) => ({
      label: `RSI ${k.slice(3)}`,
      value: row[k],
      note: row[k] === null ? '' : rsiWord(row[k]),
    })),
  ];
  return (
    <section className="mt-7" aria-label="Technicals">
      <h2 className="mb-2 text-base">Technicals</h2>
      <dl className="num text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between gap-4 border-b py-2">
            <dt className="text-ink-2">{r.label}</dt>
            <dd>
              <span className="mr-2 text-ink-3">{r.note}</span>
              <span className="font-medium">{r.value?.toFixed(1) ?? '–'}</span>
            </dd>
          </div>
        ))}
        {averages.map((a) => (
          <div key={a.n} className="flex justify-between gap-4 border-b py-2">
            <dt className="text-ink-2">{a.n}-day average</dt>
            <dd>
              {a.value !== null && (
                <span className={price >= a.value ? 'mr-2 text-up' : 'mr-2 text-down'}>
                  {price >= a.value ? 'Above by' : 'Below by'}{' '}
                  {formatPercent(Math.abs(price / a.value - 1), { sign: false, digits: 1 })}
                </span>
              )}
              <span className="font-medium">{formatPrice(a.value)}</span>
            </dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-b py-2">
          <dt className="text-ink-2">Volatility, 30 days</dt>
          <dd className="font-medium">
            {row.volatility30d === null ? '–' : formatPercent(row.volatility30d, { sign: false, digits: 0 })}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function Related({ profile }: { profile: AssetProfile }) {
  const { rows } = useRows(10_000);
  const sector = profile.sectors[0];
  const peers = useMemo(
    () =>
      (rows ?? []).filter((r) => r.base !== profile.base && sector && r.sectors.includes(sector)).slice(0, 5),
    [rows, sector, profile.base],
  );
  if (!peers.length) return null;
  return (
    <section className="mt-7" aria-label={`Also in ${sector}`}>
      <h2 className="mb-2 text-base">Also in {sector}</h2>
      <ul className="num text-sm">
        {peers.map((r) => (
          <li key={r.base} className="border-b">
            <Link to={`/asset/${r.base}`} className="row-lit flex h-9.5 items-center gap-2.5">
              <AssetIcon base={r.base} src={r.imageUrl} size={20} />
              <span className="font-semibold">{r.base}</span>
              <span className="ml-auto">
                <Sparkline values={r.sparkline} width={64} height={22} />
              </span>
              <LiveChange base={r.base} fallback={r.change24h} className="w-16 text-right" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AssetSkeleton() {
  return (
    <div className="px-(--gutter) pt-7" aria-busy="true">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="mt-4 h-9 w-44" />
      <Skeleton className="mt-6 h-14 w-full" />
      <Skeleton className="mt-6 h-72 w-full" />
    </div>
  );
}
