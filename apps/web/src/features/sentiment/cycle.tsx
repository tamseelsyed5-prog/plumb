import { bitcoinCycle, type CycleId, type CycleReading, DAY, formatLevel, formatUsdPrice } from '@plumb/core';
import { useMemo } from 'react';
import { ChartFrame, type LegendItem } from '../../charts/frame.tsx';
import { type Series, TimeChart, timeTable } from '../../charts/time-chart.tsx';
import { useDesktop } from '../../lib/hooks.ts';
import { useDailyCloses } from '../../lib/market.ts';
import { Async, Skeleton } from '../../ui/feedback.tsx';
import { Hint } from '../../ui/overlay.tsx';

const times = (v: number) => `${v.toFixed(2)}×`;
const plain = (v: number) => v.toFixed(2);

const ABOUT: Record<CycleId, { label: string; hint: string; format(v: number): string }> = {
  average200d: {
    label: 'Price to 200-day average',
    hint: 'Also called the Mayer multiple. At 1× the price equals its average over the last 200 days.',
    format: times,
  },
  average2y: {
    label: 'Price to 2-year average',
    hint: 'Someone who bought the same amount of Bitcoin every day for two years paid this average. Below 1× they have lost money so far.',
    format: times,
  },
  average200w: {
    label: 'Price to 200-week average',
    hint: 'Almost four years of prices, about as long as each past cycle of highs and lows.',
    format: times,
  },
  pi: {
    label: 'Pi cycle',
    hint: 'The 111-day average divided by twice the 350-day average. It reached 1 within days of the highs of 2017 and April 2021.',
    format: plain,
  },
  ahr999: {
    label: 'AHR999 index',
    hint: 'The price against its 200-day cost, times the price against a growth curve fitted to the age of Bitcoin. The author of the index calls readings below 0.45 cheap, and readings up to 1.2 a fair time to buy regularly.',
    format: plain,
  },
};

/** Where a reading stands among all days on record, in words. */
export function placeInHistory({ rank, since }: Pick<CycleReading, 'rank' | 'since'>): string {
  const year = new Date(since).getUTCFullYear();
  if (rank === 1) return `The highest since ${year}`;
  if (rank === 0) return `The lowest since ${year}`;
  // Rounded down, so nothing short of every day reads 100%.
  const share = (v: number) => `${Math.floor(v * 100 + 1e-9)}% of days since ${year}`;
  return rank >= 0.5 ? `Higher than on ${share(rank)}` : `Lower than on ${share(1 - rank)}`;
}

/** Bitcoin against its long averages: the slow view next to the daily mood. */
export function Cycle() {
  const query = useDailyCloses('BTC');
  const height = useDesktop() ? 400 : 300;
  const history = query.data?.data;
  const cycle = useMemo(() => history && bitcoinCycle(history), [history]);
  const series = useMemo((): Series[] => {
    if (!history || !cycle) return [];
    // One point a week, counted back from today, is all that a screen can show of so many years.
    const weekly = (values: readonly number[]) =>
      values.flatMap((value, i) =>
        (values.length - 1 - i) % 7 === 0 && Number.isFinite(value)
          ? [{ time: history.first + i * DAY, value }]
          : [],
      );
    return [
      { id: 'price', label: 'Price', color: 'var(--ink)', points: weekly(history.closes) },
      {
        id: 'average200w',
        label: '200-week average',
        color: 'var(--depth-4)',
        points: weekly(cycle.average200w),
      },
      {
        id: 'double350d',
        label: 'Twice the 350-day average',
        color: 'var(--ink-3)',
        dash: true,
        points: weekly(cycle.double350d),
      },
    ];
  }, [history, cycle]);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_23rem]">
      <ChartFrame
        title="Bitcoin against its long averages"
        hint="Equal distances are equal percentages here, so moves of years ago can be compared with recent ones. Twice the 350-day average is the line that the Pi cycle watches."
        legend={series.map(
          (s): LegendItem => ({
            label: s.label,
            color: s.color,
            shape: s.dash ? 'dash' : 'line',
          }),
        )}
        source={query.data}
        table={timeTable(series, formatUsdPrice)}
      >
        <Async
          query={query}
          what="the price history"
          skeleton={<Skeleton className="h-75 w-full lg:h-100" />}
          empty={{ when: (d) => d.data.closes.length < 2, title: 'No price history' }}
        >
          {() => (
            <TimeChart
              series={series}
              height={height}
              log
              format={formatUsdPrice}
              axisFormat={formatLevel}
              label="Bitcoin price with two long averages, one point a week"
            />
          )}
        </Async>
      </ChartFrame>
      <Places readings={cycle?.readings} />
    </div>
  );
}

function Places({ readings }: { readings: CycleReading[] | undefined }) {
  return (
    <section className="min-w-0" aria-label="Compared with its own past">
      <h2 className="flex min-h-8 items-center text-base">Compared with its own past</h2>
      {!readings ? (
        <Skeleton className="mt-3 h-80 w-full" />
      ) : readings.length === 0 ? (
        <p className="mt-2 text-ink-2 text-sm">
          These readings need more than a year of prices beyond their average, which the current source does
          not have.
        </p>
      ) : (
        <>
          <p className="mb-1 flex justify-between text-2xs text-ink-3" aria-hidden="true">
            <span>Lowest on record</span>
            <span>Highest on record</span>
          </p>
          <dl className="divide-y">
            {readings.map((r) => (
              <div key={r.id} className="grid grid-cols-[1fr_auto] gap-x-3 pt-2 pb-2.5">
                <dt className="flex items-center gap-1.5 text-sm">
                  {ABOUT[r.id].label}
                  <Hint label={ABOUT[r.id].label}>{ABOUT[r.id].hint}</Hint>
                </dt>
                <dd className="num text-right font-medium">{ABOUT[r.id].format(r.value)}</dd>
                <dd className="col-span-2">
                  <span className="relative my-1.5 block h-1.5 rounded-full bg-s3" aria-hidden="true">
                    <span
                      className="absolute -inset-y-1 w-1 -translate-x-1/2 rounded-full bg-ink ring-2 ring-paper"
                      style={{ left: `${(2 + r.rank * 96).toFixed(1)}%` }}
                    />
                  </span>
                  <span className="num text-ink-2 text-xs">{placeInHistory(r)}</span>
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-1 text-ink-3 text-xs">
            Only a few cycles are on record, and each has been different. This describes the past and is not a
            forecast.
          </p>
        </>
      )}
    </section>
  );
}
