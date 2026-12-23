import {
  type AltSeason,
  aftermath,
  altSeason,
  breadth,
  derivativesTotals,
  distribution,
  FEAR_GREED_BANDS,
  fearGreedLabel,
  formatLevel,
  formatPercent,
  formatUsd,
  formatUsdPrice,
  isRiskAsset,
  isStable,
  LEVERAGE_BANDS,
  leverageHeat,
  type MarketRow,
  PERP_VENUES,
  type TimeValue,
} from '@plumb/core';
import { type ReactNode, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Balance, BarList, PlumbScale, SplitBar } from '../../charts/bars.tsx';
import { ChartFrame, Provenance } from '../../charts/frame.tsx';
import { binTable, Histogram } from '../../charts/histogram.tsx';
import { RsiMap } from '../../charts/rsi-map.tsx';
import { type Series, TimeChart, timeTable, useCursor } from '../../charts/time-chart.tsx';
import {
  useBars,
  useDerivatives,
  useFearGreed,
  useLiquidationHistory,
  useLongShortHistory,
  useMainMarket,
  useRows,
} from '../../lib/market.ts';
import { AssetIcon } from '../../ui/asset.tsx';
import { Segmented } from '../../ui/controls.tsx';
import { Async, Failed, Skeleton, TextSkeleton } from '../../ui/feedback.tsx';
import { Signed, Stat } from '../../ui/figure.tsx';
import { Hint } from '../../ui/overlay.tsx';
import { Page, Section } from '../../ui/page.tsx';
import { LAST_DAY, liquidationWindow } from '../derivatives/figures.ts';
import { Cycle } from './cycle.tsx';

/** As much daily history as one request returns everywhere. */
const HISTORY = 1_000;
const percent0 = (v: number) => formatPercent(v, { sign: false, digits: 0 });

export default function Sentiment() {
  const { rows, universe } = useRows(5_000);
  const index = useFearGreed(HISTORY);
  const readings = index.data?.data;
  const season = useMemo(() => rows && altSeason(rows), [rows]);
  return (
    <Page
      title="Sentiment"
      heading={<Headline readings={readings} failed={!!index.error} />}
      lead={<Lead rows={rows} season={season} />}
    >
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] border-y max-lg:divide-y lg:grid-cols-3 lg:divide-x">
        <FearGreed readings={readings} error={index.error} retry={() => void index.refetch()} />
        <Season season={season} />
        <Leverage rows={rows} />
      </div>
      <History query={index} />
      <Section>
        <Cycle />
      </Section>
      <Section>
        {universe.error && !rows ? (
          <Failed what="the market list" error={universe.error} retry={() => void universe.refetch()} />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_23rem]">
            <Breadth rows={rows} />
            <aside className="min-w-0">
              <Dominance rows={rows} />
              <Ahead season={season} rows={rows} />
            </aside>
          </div>
        )}
      </Section>
      <Section>
        <Rsi rows={rows} />
      </Section>
    </Page>
  );
}

// ── What it says in words ──────────────────────────────────────────────

const MOOD: Record<string, string> = {
  'Extreme fear': 'very fearful',
  Fear: 'fearful',
  Neutral: 'undecided',
  Greed: 'greedy',
  'Extreme greed': 'very greedy',
};

/** The mood, and how it compares with a week ago. */
export function moodSentence(readings: readonly TimeValue[]): string {
  const now = readings.at(-1)!.value;
  const before = readings.at(-8)?.value;
  const label = fearGreedLabel(now);
  const start = `Traders are ${MOOD[label]}`;
  if (before === undefined) return start;
  const change = now - before;
  if (Math.abs(change) < 4) return `${start}, much as they were a week ago`;
  if (label === 'Neutral') return `${start}, ${change > 0 ? 'less worried' : 'less hopeful'} than a week ago`;
  const stronger = now < 50 ? change < 0 : change > 0;
  return `${start}, ${stronger ? 'more' : 'less'} so than a week ago`;
}

function Headline({ readings, failed }: { readings: TimeValue[] | undefined; failed: boolean }) {
  if (readings?.length) return moodSentence(readings);
  if (failed) return 'Sentiment';
  return <TextSkeleton lines={2} />;
}

function Lead({ rows, season }: { rows: MarketRow[] | undefined; season: AltSeason | null | undefined }) {
  const day = useMemo(() => rows && breadth(rows.filter(isRiskAsset).map((r) => r.change24h)), [rows]);
  if (!day) return <TextSkeleton lines={2} />;
  return (
    <>
      {percent0(day.share)} of assets are up today.
      {season &&
        ` ${season.value} of every 100 large altcoins did better than Bitcoin over the last three months.`}
    </>
  );
}

// ── Three readings ─────────────────────────────────────────────────────

function Reading({
  title,
  hint,
  value,
  band,
  bands,
  children,
}: {
  title: string;
  hint: ReactNode;
  value: number;
  band: string;
  bands: readonly { to: number; label: string }[];
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="min-w-0 py-5 lg:px-6 lg:first:pl-0 lg:last:pr-0">
      <h2 className="flex items-center gap-1.5 text-base">
        {title}
        <Hint label={title}>{hint}</Hint>
      </h2>
      <p className="mt-2 mb-1 flex items-baseline gap-2">
        <span className="wide num font-semibold text-3xl">{Math.round(value)}</span>
        <span className="font-medium">{band}</span>
      </p>
      <PlumbScale value={value} bands={bands} active={band} label={title} />
      <div className="mt-4">{children}</div>
    </section>
  );
}

const Waiting = () => (
  <div className="py-5 lg:px-6 lg:first:pl-0 lg:last:pr-0" aria-busy="true">
    <Skeleton className="h-5 w-32" />
    <Skeleton className="mt-3 h-9 w-28" />
    <Skeleton className="mt-9 h-2 w-full" />
    <Skeleton className="mt-8 h-16 w-full" />
  </div>
);

function FearGreed({
  readings,
  error,
  retry,
}: {
  readings: TimeValue[] | undefined;
  error: unknown;
  retry(): void;
}) {
  if (!readings?.length)
    return error ? <Failed what="fear and greed" error={error} retry={retry} /> : <Waiting />;
  const now = readings.at(-1)!.value;
  return (
    <Reading
      title="Fear and greed"
      hint="Published once a day for Bitcoin. It combines volatility, volume, social media, search interest and Bitcoin's share of the market. Many read extreme fear as a time others are selling too cheaply, and extreme greed as a warning."
      value={now}
      band={fearGreedLabel(now)}
      bands={FEAR_GREED_BANDS}
    >
      <dl className="grid grid-cols-3 gap-4">
        {(
          [
            ['Yesterday', 1],
            ['A week ago', 7],
            ['A month ago', 30],
          ] as const
        ).map(([label, ago]) => {
          const v = readings.at(-1 - ago)?.value;
          return (
            <Stat
              key={ago}
              label={label}
              value={v === undefined ? '–' : Math.round(v)}
              note={v !== undefined && fearGreedLabel(v)}
            />
          );
        })}
      </dl>
    </Reading>
  );
}

const SEASON_BANDS = [
  { to: 25, label: 'Bitcoin season' },
  { to: 75, label: 'Neutral' },
  { to: 100, label: 'Altcoin season' },
];

function Season({ season }: { season: AltSeason | null | undefined }) {
  if (season === undefined) return <Waiting />;
  if (season === null)
    return (
      <section aria-label="Altcoin season" className="py-5 lg:px-6">
        <h2 className="text-base">Altcoin season</h2>
        <p className="mt-2 text-ink-2 text-sm">
          This needs 90-day changes for at least ten coins, which the current source does not provide.
        </p>
      </section>
    );
  const best = season.leaders[0]!;
  return (
    <Reading
      title="Altcoin season"
      hint={`The share of the ${season.sample} largest coins that did better than Bitcoin over 90 days, without stablecoins and wrapped tokens. 75 or more is altcoin season and 25 or less is Bitcoin season.`}
      value={season.value}
      band={season.label}
      bands={SEASON_BANDS}
    >
      <dl className="grid grid-cols-3 gap-4">
        <Stat
          label="Ahead of Bitcoin"
          value={Math.round((season.value / 100) * season.sample)}
          note={`of ${season.sample} coins`}
        />
        <Stat label="Bitcoin" value={<Signed value={season.btcChange} />} note="90 days" />
        <Stat
          label={
            <>
              Best,{' '}
              <Link to={`/asset/${best.base}`} className="underline-offset-2 hoverable:hover:underline">
                {best.base}
              </Link>
            </>
          }
          value={<Signed value={best.change} />}
          note="90 days"
        />
      </dl>
    </Reading>
  );
}

function Leverage({ rows }: { rows: MarketRow[] | undefined }) {
  const { rows: futures, quotes } = useDerivatives();
  const liquidated = liquidationWindow(
    useLiquidationHistory(null, LAST_DAY.interval, LAST_DAY.limit).data,
    24,
  );
  const accounts = useLongShortHistory('BTC', '1h', 24).data;
  const heat = useMemo(() => {
    if (!rows || !futures.length) return undefined;
    const totals = derivativesTotals(futures);
    const sized = rows.filter((r) => r.marketCap && r.openInterest);
    const sum = (k: 'marketCap' | 'openInterest') => sized.reduce((s, r) => s + r[k]!, 0);
    const longs = (accounts ?? []).flatMap((v) => v.points.at(-1)?.long ?? []);
    return leverageHeat({
      funding8h: totals.funding8h,
      // Without one of the exchanges the sum is too small to compare with anything.
      oiToMarketCap: PERP_VENUES.every((v) => quotes.some((q) => q.venue === v))
        ? sum('openInterest') / sum('marketCap')
        : Number.NaN,
      longShare: longs.reduce((a, b) => a + b, 0) / longs.length,
      // A record that began an hour ago would make any day look calm.
      liquidationsToOi: liquidated?.whole ? liquidated.total / totals.openInterest : Number.NaN,
    });
  }, [rows, futures, quotes, accounts, liquidated?.whole, liquidated?.total]);
  if (!heat) return <Waiting />;
  return (
    <Reading
      title="Leverage"
      hint="How stretched futures traders are, whichever way they lean. The parts below count equally, and one without a full record is left out. When this is high, small moves can turn into large ones, because more positions are close to being liquidated."
      value={heat.value}
      band={heat.label}
      bands={LEVERAGE_BANDS}
    >
      <ul className="num grid gap-1.5 text-sm">
        {heat.parts.map((p) => (
          <li key={p.label} className="grid grid-cols-[1fr_5rem_1.75rem] items-center gap-3">
            <span className="truncate text-ink-2">{p.label}</span>
            <span className="h-1.5 rounded-full bg-s3" aria-hidden="true">
              <span
                className="block h-full rounded-full bg-ink-2"
                style={{ width: `${Math.max(2, p.value ?? 0)}%`, opacity: p.value === null ? 0 : 1 }}
              />
            </span>
            <span className="text-right font-medium">{p.value === null ? '–' : Math.round(p.value)}</span>
          </li>
        ))}
      </ul>
    </Reading>
  );
}

// ── History ────────────────────────────────────────────────────────────

type Span = '90' | '365' | '1000';
const SPANS: { value: Span; label: string; title: string }[] = [
  { value: '90', label: '90D', title: '90 days' },
  { value: '365', label: '1Y', title: 'One year' },
  { value: '1000', label: 'All', title: 'About three years' },
];
const EDGES = [
  { value: 25, label: 'Extreme fear', below: true },
  { value: 75, label: 'Extreme greed' },
];
const SCALE = [0, 100] as const;
const whole = (v: number) => String(Math.round(v));

function History({ query }: { query: ReturnType<typeof useFearGreed> }) {
  const [span, setSpan] = useState<Span>('365');
  const cursor = useCursor();
  const key = useMainMarket('BTC')?.key ?? null;
  const bars = useBars(key, '1d', HISTORY);
  const all = query.data?.data;
  const opens = useMemo(() => bars.data?.map((b) => ({ time: b.time, value: b.open })), [bars.data]);
  const index = useMemo(
    (): Series[] => [
      {
        id: 'index',
        label: 'Fear and greed',
        color: 'var(--ink)',
        points: all?.slice(-Number(span)) ?? [],
      },
    ],
    [all, span],
  );
  const price = useMemo((): Series[] => {
    const from = index[0]!.points[0]?.time ?? 0;
    return [
      {
        id: 'price',
        label: 'Bitcoin',
        color: 'var(--ink)',
        points: opens?.filter((b) => b.time >= from) ?? [],
      },
    ];
  }, [opens, index]);
  return (
    <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_23rem]">
      <div className="min-w-0">
        <ChartFrame
          title="Fear and greed over time"
          controls={<Segmented label="Period" value={span} onChange={setSpan} options={SPANS} />}
          source={query.data}
          table={timeTable(index, whole)}
        >
          <Async
            query={query}
            what="fear and greed"
            skeleton={<Skeleton className="h-60 w-full" />}
            empty={{ when: (d) => d.data.length < 2, title: 'No history yet' }}
          >
            {() => (
              <TimeChart
                series={index}
                height={240}
                format={(v) => `${whole(v)}, ${fearGreedLabel(v).toLowerCase()}`}
                axisFormat={whole}
                domain={SCALE}
                references={EDGES}
                label="Fear and greed index, 0 to 100"
                cursor={cursor}
              />
            )}
          </Async>
        </ChartFrame>
        <ChartFrame title="Bitcoin price" level="h3" className="mt-6">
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
                label="Bitcoin price"
                cursor={cursor}
              />
            )}
          </Async>
        </ChartFrame>
      </div>
      <Aftermaths readings={all} opens={opens} />
    </div>
  );
}

const WITHIN = 5;

/** What Bitcoin did after days that felt like today, with the caveats that such figures need. */
function Aftermaths({
  readings,
  opens,
}: {
  readings: TimeValue[] | undefined;
  opens: TimeValue[] | undefined;
}) {
  const now = readings?.at(-1)?.value;
  const rows = useMemo(
    () =>
      readings && opens && now !== undefined ? aftermath(readings, opens, now, WITHIN, [7, 30, 90]) : null,
    [readings, opens, now],
  );
  return (
    <aside className="min-w-0" aria-label="After similar readings">
      <h2 className="mb-1 flex min-h-8 items-center text-base">After similar readings</h2>
      {!rows || now === undefined ? (
        <Skeleton className="h-52 w-full" />
      ) : (
        <>
          <p className="mb-3 text-ink-2 text-sm">
            What Bitcoin did after past days that read {Math.round(now - WITHIN)} to{' '}
            {Math.round(now + WITHIN)}.
          </p>
          <table className="num w-full text-sm">
            <thead className="text-ink-3 text-xs">
              <tr className="border-b">
                {['After', 'Was higher', 'Middle outcome', 'Days'].map((h, i) => (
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
              {rows.map((r) => (
                <tr key={r.days} className="border-b last:border-0">
                  <th scope="row" className="py-2.5 text-left font-normal">
                    {r.days} days
                  </th>
                  <td className="py-2.5 pl-3 text-right font-medium">
                    {r.sample ? percent0(r.higher) : '–'}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <Signed
                      value={r.sample ? r.medianChange : null}
                      format={(v) => formatPercent(v, { digits: 1 })}
                    />
                  </td>
                  <td className="py-2.5 pl-3 text-right text-ink-2">{r.sample}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-ink-3 text-xs">
            Days in a row share most of their outcome, so these are far fewer separate cases than the count
            suggests. It describes the past and is not a forecast.
          </p>
        </>
      )}
    </aside>
  );
}

// ── Breadth and share ──────────────────────────────────────────────────

const PERIODS = {
  change24h: { label: '24H', words: '24 hours', width: 0.02, limit: 0.16 },
  change7d: { label: '7D', words: '7 days', width: 0.05, limit: 0.4 },
  change30d: { label: '30D', words: '30 days', width: 0.1, limit: 0.8 },
} as const;
type Period = keyof typeof PERIODS;
const edge = (v: number) => (Math.abs(v) < 1e-9 ? '0%' : formatPercent(v, { digits: 0 }));

function Breadth({ rows }: { rows: MarketRow[] | undefined }) {
  const [period, setPeriod] = useState<Period>('change24h');
  const p = PERIODS[period];
  const changes = useMemo(() => rows?.filter(isRiskAsset).map((r) => r[period]), [rows, period]);
  const bins = useMemo(() => changes && distribution(changes, p.width, p.limit), [changes, p]);
  const b = changes && breadth(changes);
  return (
    <ChartFrame
      title="How wide the move is"
      hint="Each bar counts the assets whose price changed by that much. A market led by a few large coins has most of its bars on the other side of zero."
      controls={
        <Segmented
          label="Period"
          value={period}
          onChange={setPeriod}
          options={(Object.keys(PERIODS) as Period[]).map((k) => ({
            value: k,
            label: PERIODS[k].label,
            title: PERIODS[k].words,
          }))}
        />
      }
      table={bins && binTable(bins, edge, ['Change', 'Assets'])}
    >
      {!bins || !b ? (
        <Skeleton className="h-72 w-full" />
      ) : b.advancing + b.declining === 0 ? (
        <p className="py-16 text-center text-ink-2 text-sm">
          The current source does not publish changes over {p.words}.
        </p>
      ) : (
        <>
          <Histogram
            bins={bins}
            format={edge}
            label={`Change over ${p.words}, all assets`}
            noun="assets"
            height={230}
          />
          <div className="mt-4 grid items-end gap-x-8 gap-y-3 sm:grid-cols-[1fr_auto]">
            <Balance
              up={b.advancing / (b.advancing + b.declining)}
              upLabel={`up, ${b.advancing} assets`}
              downLabel={`${b.declining} assets, down`}
            />
            <p className="num text-ink-2 text-sm">
              Middle asset{' '}
              <Signed
                value={b.medianChange}
                format={(v) => formatPercent(v, { digits: 1 })}
                className="font-medium"
              />
            </p>
          </div>
        </>
      )}
    </ChartFrame>
  );
}

function Dominance({ rows }: { rows: MarketRow[] | undefined }) {
  const parts = useMemo(() => {
    if (!rows) return null;
    const sum = (f: (r: MarketRow) => boolean) =>
      rows.reduce((s, r) => s + (r.assetClass === 'crypto' && f(r) ? (r.marketCap ?? 0) : 0), 0);
    const btc = sum((r) => r.base === 'BTC');
    const eth = sum((r) => r.base === 'ETH');
    const stable = sum((r) => isStable(r.base));
    return [
      { id: 'btc', label: 'Bitcoin', value: btc, color: 'var(--depth-4)' },
      { id: 'eth', label: 'Ether', value: eth, color: 'var(--depth-3)' },
      { id: 'stable', label: 'Stablecoins', value: stable, color: 'var(--depth-2)' },
      {
        id: 'rest',
        label: 'Everything else',
        value: sum(() => true) - btc - eth - stable,
        color: 'var(--line-strong)',
      },
    ];
  }, [rows]);
  return (
    <section aria-label="Share of market cap">
      <h2 className="mb-3 flex min-h-8 items-center gap-1.5 text-base">
        Share of market cap
        <Hint label="Share of market cap">
          Of the coins this app lists. Bitcoin's share usually grows when traders avoid risk, and money parked
          in stablecoins has left the market without leaving crypto.
        </Hint>
      </h2>
      {parts ? <SplitBar label="Share of market cap" parts={parts} /> : <Skeleton className="h-28 w-full" />}
      {rows && (
        <p className="num mt-2 text-ink-3 text-xs">
          {formatUsd(parts?.reduce((s, p) => s + p.value, 0))} in total
        </p>
      )}
    </section>
  );
}

function Ahead({ season, rows }: { season: AltSeason | null | undefined; rows: MarketRow[] | undefined }) {
  if (season === null) return null;
  const top = season?.leaders.slice(0, 7);
  return (
    <section aria-label="Largest gains over 90 days" className="mt-6">
      <h2 className="mb-2 text-base">Largest gains over 90 days</h2>
      {top ? (
        <BarList
          label="Largest gains over 90 days"
          items={top.map((l) => ({
            id: l.base,
            label: (
              <span className="flex items-center gap-2">
                <AssetIcon base={l.base} src={rows?.find((r) => r.base === l.base)?.imageUrl} size={18} />
                <span className="truncate">{l.base}</span>
              </span>
            ),
            value: l.change,
            text: formatPercent(l.change, { digits: 0 }),
            color: l.change < 0 ? 'var(--down)' : 'var(--up)',
            to: `/asset/${l.base}`,
          }))}
        />
      ) : (
        <Skeleton className="h-56 w-full" />
      )}
    </section>
  );
}

// ── Momentum ───────────────────────────────────────────────────────────

type RsiSpan = 'rsi1h' | 'rsi4h' | 'rsi1d';
const RSI_SPANS: { value: RsiSpan; label: string; title: string }[] = [
  { value: 'rsi1h', label: '1h', title: 'One-hour candles' },
  { value: 'rsi4h', label: '4h', title: 'Four-hour candles' },
  { value: 'rsi1d', label: '1d', title: 'Daily candles' },
];

function Rsi({ rows }: { rows: MarketRow[] | undefined }) {
  const [span, setSpan] = useState<RsiSpan>('rsi4h');
  const points = useMemo(
    () =>
      rows
        ?.filter((r) => isRiskAsset(r) && r[span] !== null)
        .map((r) => ({ base: r.base, rank: r.rank ?? 9_999, value: r[span]! }))
        .sort((a, b) => a.rank - b.rank)
        .slice(0, 120),
    [rows, span],
  );
  const hot = points?.filter((p) => p.value >= 70).length ?? 0;
  const cold = points?.filter((p) => p.value <= 30).length ?? 0;
  const say = (n: number, what: string) => `${n || 'None'} ${n === 1 ? 'is' : 'are'} ${what}`;
  return (
    <ChartFrame
      title="Relative strength of every asset"
      hint="RSI compares recent gains with recent losses, from 0 to 100, over 14 candles. Above 70 is called overbought and below 30 oversold. In a strong trend either can last for a long time."
      controls={<Segmented label="Candles" value={span} onChange={setSpan} options={RSI_SPANS} />}
      table={
        points &&
        (() => ({
          head: ['Asset', 'RSI'],
          rows: [...points].sort((a, b) => b.value - a.value).map((p) => [p.base, p.value]),
          show: (v, c) => (c === 1 ? Number(v).toFixed(1) : String(v)),
        }))
      }
    >
      {!points?.length ? (
        <Skeleton className="h-96 w-full" />
      ) : (
        <>
          <p className="mb-3 text-ink-2 text-sm">
            {say(hot, 'overbought')} and {cold || 'none'} {cold === 1 ? 'is' : 'are'} oversold, of{' '}
            {points.length} assets.
          </p>
          <RsiMap points={points} label={`RSI of ${points.length} assets by market cap`} />
          <Provenance via="Worked out from exchange candles" />
        </>
      )}
    </ChartFrame>
  );
}
