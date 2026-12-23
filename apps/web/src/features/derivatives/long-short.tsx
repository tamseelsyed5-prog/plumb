import {
  type Bar,
  formatLevel,
  formatPercent,
  formatUsd,
  formatUsdPrice,
  type Instrument,
  VENUE_NAMES,
} from '@plumb/core';
import { useMemo, useState } from 'react';
import { Balance } from '../../charts/bars.tsx';
import { ChartFrame } from '../../charts/frame.tsx';
import { type Series, TimeChart, timeTable, useCursor } from '../../charts/time-chart.tsx';
import { useDesktop } from '../../lib/hooks.ts';
import { useBars, useLongShortHistory, useMainMarket, useMarketIndex } from '../../lib/market.ts';
import { together } from '../../lib/series.ts';
import { VenueName, venueColor } from '../../ui/asset.tsx';
import { Async, Empty, Skeleton, TextSkeleton } from '../../ui/feedback.tsx';
import { Signed } from '../../ui/figure.tsx';
import { RANGES, type Range, spanOf } from './figures.ts';
import { DerivativesPage, FuturesAssetPicker, RangePicker, useAsset } from './frame.tsx';

const share = (v: number) => formatPercent(v, { sign: false, digits: 1 });
const HALF = [{ value: 0.5, label: 'Even' }];

export default function LongShort() {
  const { base, setBase } = useAsset();
  const [range, setRange] = useState<Range>('7d');
  const { interval, limit } = RANGES[range];
  const query = useLongShortHistory(base, interval, limit);
  const index = useMarketIndex();
  const bars = useBars(useMainMarket(base)?.key ?? null, interval, limit);
  const wide = useDesktop();
  const cursor = useCursor();
  const series = useMemo(
    () =>
      (query.data ?? [])
        .filter((v) => v.points.length > 1)
        .map(
          (v): Series => ({
            id: v.venue,
            label: VENUE_NAMES[v.venue],
            color: venueColor(v.venue),
            points: v.points.map((p) => ({ time: p.time, value: p.long })),
          }),
        ),
    [query.data],
  );
  const now = series.map((s) => ({ id: s.id, long: s.points.at(-1)!.value }));
  const mean = now.length ? now.reduce((s, v) => s + v.long, 0) / now.length : null;
  // From where every exchange has begun, or one that starts later would look like a change.
  const first = useMemo(() => together(series).map((s) => s.points[0]!), [series]);
  const before = first.length ? first.reduce((s, p) => s + p.value, 0) / first.length : null;
  const moved = mean !== null && before !== null ? mean - before : 0;
  const span = spanOf(range, first[0]?.time);
  return (
    <DerivativesPage
      title={`${base} long/short`}
      heading={
        query.isPending ? (
          <TextSkeleton lines={2} />
        ) : mean === null ? (
          `${base} long/short`
        ) : (
          `${share(mean)} of ${base} accounts are long`
        )
      }
      lead={
        query.isPending ? (
          <TextSkeleton lines={3} />
        ) : mean === null || before === null ? (
          'How many accounts hold a long, against how many hold a short.'
        ) : (
          <>
            {Math.abs(moved) < 0.005
              ? `Little changed ${span.within}.`
              : `${moved > 0 ? 'Up' : 'Down'} from ${share(before)} ${span.ago}.`}{' '}
            Many accounts on one side means a crowd of small traders there, since every long has a short of
            the same size.
          </>
        )
      }
      actions={<FuturesAssetPicker value={base} onChange={setBase} />}
    >
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <ChartFrame
          title="Accounts that are long"
          hint="Counted by account, not by size. When most accounts are long, larger traders are on the other side."
          legend={series.map((s) => ({ label: s.label, color: s.color, shape: 'line' }))}
          controls={<RangePicker value={range} onChange={setRange} />}
          table={timeTable(series, share)}
        >
          <Async
            query={query}
            what="long/short figures"
            skeleton={<Skeleton className="h-67 w-full lg:h-82" />}
            empty={{
              when: () => !series.length,
              title: 'No figures for this asset',
              detail: `Binance, Bybit and OKX publish account ratios, but none for ${base}.`,
            }}
          >
            {() => (
              <TimeChart
                series={series}
                height={wide ? 300 : 240}
                format={share}
                axisFormat={(v) => formatPercent(v, { sign: false, digits: 0 })}
                references={HALF}
                label={`Share of ${base} accounts that are long`}
                cursor={cursor}
              />
            )}
          </Async>
        </ChartFrame>
        <section aria-label="By exchange" className="min-w-0">
          <h2 className="mb-3 flex min-h-8 items-center text-base">Now, by exchange</h2>
          {now.length ? (
            <ul className="grid gap-5">
              {now.map((v) => (
                <li key={v.id}>
                  <p className="mb-1.5 flex justify-between text-sm">
                    <VenueName venue={v.id as never} />
                    <span className="num text-ink-3">
                      {(v.long / (1 - v.long)).toFixed(2)} longs per short
                    </span>
                  </p>
                  <Balance up={v.long} upLabel="long" downLabel="short" />
                </li>
              ))}
            </ul>
          ) : query.data ? (
            <p className="text-ink-2 text-sm">Nothing to show.</p>
          ) : (
            <Skeleton className="h-40 w-full" />
          )}
        </section>
        <TakerFlow
          base={base}
          range={range}
          market={
            !index || index.pending.includes('binance')
              ? undefined
              : (index.byBase.get(base)?.find((m) => m.venue === 'binance') ?? null)
          }
          cursor={cursor}
        />
        <Price bars={bars} base={base} cursor={cursor} />
      </div>
    </DerivativesPage>
  );
}

type Cursor = ReturnType<typeof useCursor>;

/** Who crossed the spread. Unlike the account ratio, this is measured in money. Only Binance publishes it. */
function TakerFlow({
  base,
  range,
  market,
  cursor,
}: {
  base: string;
  range: Range;
  /** Binance's perpetual or, where that is out of reach, its spot market. Undefined until the markets are known. */
  market: Instrument | null | undefined;
  cursor: Cursor;
}) {
  const { interval, limit } = RANGES[range];
  const bars = useBars(market?.key ?? null, interval, limit);
  const flow = useMemo(() => {
    const known = (bars.data ?? []).filter(
      (b): b is Bar & { takerBuyVolume: number } => b.takerBuyVolume !== undefined,
    );
    // Bars count coins, so each is valued at its own average price.
    const usd = (b: Bar, v: number) => v * ((b.high + b.low + b.close) / 3);
    const buys = known.map((b) => ({ time: b.time, value: usd(b, b.takerBuyVolume) }));
    const sells = known.map((b) => ({ time: b.time, value: usd(b, b.volume - b.takerBuyVolume) }));
    let sum = 0;
    const net = buys.map((b, i) => {
      sum += b.value - sells[i]!.value;
      return { time: b.time, value: sum };
    });
    return { buys, sells, net, total: sum };
  }, [bars.data]);
  const difference = useMemo(
    (): Series[] => [
      {
        id: 'delta',
        label: 'Bought minus sold',
        color: 'var(--up)',
        points: flow.buys.map((b, i) => ({ time: b.time, value: b.value - flow.sells[i]!.value })),
      },
    ],
    [flow],
  );
  const net = useMemo(
    (): Series[] => [{ id: 'net', label: 'Running total', color: 'var(--ink)', points: flow.net }],
    [flow],
  );
  const place = market?.kind === 'spot' ? 'spot market' : 'perpetual';
  return (
    <ChartFrame
      title="Market orders, bought minus sold"
      hint={`Every trade has a buyer and a seller. This counts the side that was in a hurry and took the price on offer, in Binance’s ${place}.`}
      table={timeTable([...difference, ...net], formatUsd)}
    >
      {market === null ? (
        <Empty title="Not published for this asset">
          Of these exchanges only Binance says who took the price on offer, and it has no {base} market here.
        </Empty>
      ) : (
        <Async
          query={bars}
          what="trading volume"
          skeleton={<Skeleton className="h-52 w-full" />}
          empty={{ when: () => flow.buys.length < 2, title: 'Not published for this market' }}
        >
          {() => (
            <>
              <p className="mb-3 text-ink-2 text-sm">
                Buyers took <Signed value={flow.total} format={() => formatUsd(Math.abs(flow.total))} />{' '}
                {flow.total >= 0 ? 'more' : 'less'} than sellers {spanOf(range, flow.buys[0]?.time).over}
                {market?.kind === 'spot' && ' on Binance’s spot market'}.
              </p>
              <TimeChart
                series={difference}
                shape="signed"
                height={200}
                format={formatUsd}
                label={`${base} market orders, bought minus sold`}
                cursor={cursor}
              />
            </>
          )}
        </Async>
      )}
    </ChartFrame>
  );
}

function Price({ bars, base, cursor }: { bars: ReturnType<typeof useBars>; base: string; cursor: Cursor }) {
  const price = useMemo(
    (): Series[] => [
      {
        id: 'price',
        label: 'Price',
        color: 'var(--ink)',
        points: (bars.data ?? []).map((b) => ({ time: b.time, value: b.close })),
      },
    ],
    [bars.data],
  );
  return (
    <ChartFrame title="Price" className="min-w-0">
      <Async
        query={bars}
        what="prices"
        skeleton={<Skeleton className="h-52 w-full" />}
        empty={{ when: (b) => b.length < 2, title: 'No price history' }}
      >
        {() => (
          <TimeChart
            series={price}
            height={236}
            format={formatUsdPrice}
            axisFormat={formatLevel}
            label={`${base} price`}
            cursor={cursor}
          />
        )}
      </Async>
    </ChartFrame>
  );
}
