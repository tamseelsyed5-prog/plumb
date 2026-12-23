import {
  byExpiry,
  byStrike,
  DAY,
  type ExpirySummary,
  formatCompact,
  formatDuration,
  formatLevel,
  formatPercent,
  formatPrice,
  formatUsd,
  maxPain,
  type OptionQuote,
} from '@plumb/core';
import { clsx } from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ChartFrame } from '../../charts/frame.tsx';
import { StrikeChart } from '../../charts/strikes.tsx';
import { XyChart } from '../../charts/xy-chart.tsx';
import { useDesktop } from '../../lib/hooks.ts';
import { useOptions } from '../../lib/market.ts';
import { useFlag } from '../../lib/session.ts';
import { useTick } from '../../lib/ticks.ts';
import { formatTime, useNow } from '../../lib/time.ts';
import { ButtonLink } from '../../ui/button.tsx';
import { Segmented, Select } from '../../ui/controls.tsx';
import { Async, Empty, Skeleton, TextSkeleton } from '../../ui/feedback.tsx';
import { Stat } from '../../ui/figure.tsx';
import { Hint } from '../../ui/overlay.tsx';
import { DerivativesPage } from './frame.tsx';

/** Deribit lists more, but only these two trade enough for the figures to mean something. */
const BASES = ['BTC', 'ETH'] as const;
type Base = (typeof BASES)[number];
const ALL = 'all';

export default function Options() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('asset')?.toUpperCase();
  const base: Base = BASES.find((b) => b === asked) ?? 'BTC';
  const on = useFlag('options');
  const query = useOptions(base);
  const now = useNow(60_000);
  const spot = useTick(base)?.price ?? null;
  const quotes = useMemo(() => (query.data?.data ?? []).filter((q) => q.expiry > now), [query.data, now]);
  const expiries = useMemo(() => byExpiry(quotes), [quotes]);
  const [picked, setPicked] = useState<number | null>(null);
  // Starts on the expiry with the most at stake in the next three months.
  const largest = useMemo(() => {
    const soon = expiries.filter((e) => e.expiry < Date.now() + 100 * DAY);
    return (
      [...(soon.length ? soon : expiries)].sort((a, b) => b.callOi + b.putOi - a.callOi - a.putOi)[0]
        ?.expiry ?? null
    );
  }, [expiries]);
  const expiry = expiries.some((e) => e.expiry === picked) ? picked : largest;
  // biome-ignore lint/correctness/useExhaustiveDependencies: another asset has other expiries.
  useEffect(() => setPicked(null), [base]);
  const summary = expiries.find((e) => e.expiry === expiry);

  if (!on)
    return (
      <DerivativesPage title="Options">
        <Empty
          title="Options are switched off"
          className="min-h-[50dvh]"
          action={<ButtonLink to="/derivatives">Back to the overview</ButtonLink>}
        >
          Whoever runs this site has turned this section off.
        </Empty>
      </DerivativesPage>
    );
  return (
    <DerivativesPage
      title={`${base} options`}
      heading={
        summary?.maxPain ? (
          `Max pain for ${formatTime(summary.expiry, 'day')} is $${formatLevel(summary.maxPain)}`
        ) : query.isPending ? (
          <TextSkeleton lines={2} />
        ) : (
          `${base} options`
        )
      }
      lead={
        summary?.maxPain && spot ? (
          <>
            That is {formatPercent(Math.abs(summary.maxPain / spot - 1), { sign: false, digits: 1 })}{' '}
            {summary.maxPain >= spot ? 'above' : 'below'} the price now. If {base} settles there in{' '}
            {formatDuration(summary.expiry - now)}, the options that expire pay their holders the least.
          </>
        ) : query.isPending ? (
          <TextSkeleton lines={3} />
        ) : (
          'Open options on Deribit, the largest options exchange for crypto.'
        )
      }
      actions={
        <Segmented
          label="Asset"
          value={base}
          onChange={(b) =>
            setParams(
              (p) => {
                if (b === 'BTC') p.delete('asset');
                else p.set('asset', b);
                return p;
              },
              { replace: true, preventScrollReset: true },
            )
          }
          options={BASES.map((b) => ({ value: b, label: b }))}
        />
      }
    >
      <Async
        query={query}
        what={`${base} options`}
        className="mt-5"
        skeleton={<OptionsSkeleton />}
        empty={{ when: (r) => !r.data.length, title: 'No open options' }}
      >
        {(r) => (
          <Body
            quotes={quotes}
            expiries={expiries}
            expiry={expiry}
            onExpiry={setPicked}
            spot={spot}
            base={base}
            now={now}
            source={r}
          />
        )}
      </Async>
    </DerivativesPage>
  );
}

const OptionsSkeleton = () => (
  <>
    <Skeleton className="h-16 w-full" />
    <div className="mt-6 grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_23rem]">
      <Skeleton className="h-90 w-full" />
      <Skeleton className="h-90 w-full" />
    </div>
  </>
);

/** Volatility of the strikes nearest the price, where options trade most and quotes are tightest. */
function atTheMoney(quotes: readonly OptionQuote[], spot: number): number | null {
  const near = quotes
    .filter((q) => q.markIv !== null)
    .sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot))
    .slice(0, 2);
  return near.length ? near.reduce((s, q) => s + q.markIv!, 0) / near.length : null;
}

function Body({
  quotes,
  expiries,
  expiry,
  onExpiry,
  spot,
  base,
  now,
  source,
}: {
  quotes: OptionQuote[];
  expiries: ExpirySummary[];
  expiry: number | null;
  onExpiry(e: number): void;
  spot: number | null;
  base: Base;
  now: number;
  source: { via: string; asOf: number };
}) {
  const wide = useDesktop();
  const totals = useMemo(() => {
    let calls = 0;
    let puts = 0;
    let volume = 0;
    for (const q of quotes) {
      if (q.type === 'call') calls += q.openInterest;
      else puts += q.openInterest;
      volume += q.volume24h;
    }
    return { calls, puts, volume };
  }, [quotes]);
  const own = useMemo(() => quotes.filter((q) => expiry === null || q.expiry === expiry), [quotes, expiry]);
  const rows = useMemo(() => {
    const all = byStrike(own);
    // Strikes nobody would exercise stretch the axis and hide the rest.
    const biggest = Math.max(...all.map((r) => r.callOi + r.putOi), 0);
    return all.filter(
      (r) =>
        (spot ? r.strike > spot * 0.45 && r.strike < spot * 2.2 : true) ||
        r.callOi + r.putOi > biggest * 0.25,
    );
  }, [own, spot]);
  const pain = useMemo(() => maxPain(byStrike(own)), [own]);
  const smile = useMemo(() => {
    const by = new Map<number, number[]>();
    for (const q of own) {
      if (q.markIv === null || (spot && (q.strike < spot * 0.5 || q.strike > spot * 2))) continue;
      // Out-of-the-money options carry the market's opinion. The others repeat it with less volume.
      if (spot && (q.type === 'call' ? q.strike < spot * 0.995 : q.strike > spot * 1.005)) continue;
      by.set(q.strike, [...(by.get(q.strike) ?? []), q.markIv]);
    }
    return [...by]
      .map(([x, v]) => ({ x, y: v.reduce((a, b) => a + b, 0) / v.length }))
      .sort((a, b) => a.x - b.x);
  }, [own, spot]);
  const term = useMemo(
    () =>
      spot
        ? expiries
            .flatMap((e) => ({
              x: e.expiry,
              y: atTheMoney(
                quotes.filter((q) => q.expiry === e.expiry),
                spot,
              ),
            }))
            .filter((p): p is { x: number; y: number } => p.y !== null)
        : [],
    [expiries, quotes, spot],
  );
  const month = term.reduce<{ x: number; y: number } | null>(
    (best, p) => (!best || Math.abs(p.x - now - 30 * DAY) < Math.abs(best.x - now - 30 * DAY) ? p : best),
    null,
  );
  const iv = (v: number) => `${v.toFixed(1)}%`;
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-y py-3 sm:grid-cols-4">
        <Stat
          label="Open interest"
          value={spot ? formatUsd((totals.calls + totals.puts) * spot) : '–'}
          note={`${formatCompact(totals.calls + totals.puts)} ${base}`}
        />
        <Stat
          label="Traded, 24 hours"
          value={spot ? formatUsd(totals.volume * spot) : '–'}
          note={`${formatCompact(totals.volume)} ${base}`}
        />
        <Stat
          label="Puts for every call"
          value={totals.calls ? (totals.puts / totals.calls).toFixed(2) : '–'}
          note={totals.puts < totals.calls ? 'More calls than puts' : 'More puts than calls'}
        />
        <Stat label="Expected swing" value={month ? iv(month.y) : '–'} note="Implied volatility, a year" />
      </dl>
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_25rem]">
        <ChartFrame
          title="Open interest by strike"
          hint="Calls gain when the price ends above their strike, puts when it ends below. Tall bars mark levels that many traders care about."
          legend={[
            { label: 'Calls', color: 'var(--up)' },
            { label: 'Puts', color: 'var(--down)' },
          ]}
          controls={
            <Select
              compact
              aria-label="Expiry"
              value={expiry ?? ALL}
              onChange={(e) => onExpiry(Number(e.target.value))}
            >
              {expiries.map((e) => (
                <option key={e.expiry} value={e.expiry}>
                  {formatTime(e.expiry, 'date')}
                </option>
              ))}
            </Select>
          }
          source={source}
          table={() => ({
            head: ['Strike', `Calls, ${base}`, `Puts, ${base}`],
            rows: rows.map((r) => [r.strike, r.callOi, r.putOi]),
            show: (v, c) => (c === 0 ? formatLevel(Number(v)) : formatCompact(Number(v))),
          })}
        >
          <StrikeChart rows={rows} spot={spot} maxPain={pain} height={wide ? 360 : 280} />
        </ChartFrame>
        <Expiries list={expiries} current={expiry} onPick={onExpiry} spot={spot} now={now} base={base} />
        <ChartFrame
          title="Volatility by strike"
          hint="What the market charges for protection at each price. A side that stands higher is the one traders fear more."
          table={() => ({
            head: ['Strike', 'Implied volatility'],
            rows: smile.map((p) => [p.x, p.y]),
            show: (v, c) => (c === 0 ? formatLevel(Number(v)) : iv(Number(v))),
          })}
        >
          {smile.length > 2 ? (
            <XyChart
              points={smile}
              height={220}
              formatX={formatLevel}
              formatY={iv}
              label="Implied volatility by strike"
              mark={spot ? { x: spot, label: `Price ${formatPrice(spot)}` } : undefined}
              name="Volatility"
            />
          ) : (
            <Empty title="Too few strikes to draw" />
          )}
        </ChartFrame>
        <ChartFrame
          title="Volatility by expiry"
          hint="Options close to the current price. When near dates cost more than far ones, the market expects trouble soon."
          table={() => ({
            head: ['Expiry', 'Implied volatility'],
            rows: term.map((p) => [new Date(p.x).toISOString(), p.y]),
            show: (v, c) => (c === 0 ? formatTime(Date.parse(String(v)), 'date') : iv(Number(v))),
          })}
        >
          {term.length > 1 ? (
            <XyChart
              points={term}
              time
              height={220}
              formatX={(t) => formatTime(t, 'date')}
              formatY={iv}
              label="Implied volatility by expiry"
              dots
              name="Volatility"
            />
          ) : (
            <Empty title="Only one expiry" />
          )}
        </ChartFrame>
      </div>
    </>
  );
}

function Expiries({
  list,
  current,
  onPick,
  spot,
  now,
  base,
}: {
  list: ExpirySummary[];
  current: number | null;
  onPick(e: number): void;
  spot: number | null;
  now: number;
  base: string;
}) {
  return (
    <section aria-label="Expiries" className="min-w-0">
      <h2 className="mb-3 flex min-h-8 items-center gap-1.5 text-base">
        Expiries
        <Hint label="What the columns mean">
          Open value in dollars, puts for every call, and the price at which that expiry pays its holders
          least. Pick one to see its strikes.
        </Hint>
      </h2>
      <table className="num w-full text-sm">
        <thead className="text-ink-3 text-xs">
          <tr className="border-b">
            {['Date', 'Open', 'Put/call', 'Max pain'].map((h, i) => (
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
          {list.map((e) => {
            const total = e.callOi + e.putOi;
            const active = e.expiry === current;
            return (
              <tr key={e.expiry} className={clsx('border-b last:border-0', active && 'bg-s2')}>
                <th scope="row" className="p-0 text-left font-normal">
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => onPick(e.expiry)}
                    className={clsx(
                      'w-full py-2 pl-2 text-left hoverable:hover:underline',
                      active && 'font-semibold',
                    )}
                  >
                    {formatTime(e.expiry, 'day')}
                    <span className="ml-2 font-normal text-ink-3">
                      {formatDuration(e.expiry - now).split(' ')[0]}
                    </span>
                  </button>
                </th>
                <td className="py-2 pl-3 text-right font-medium">
                  {spot ? formatUsd(total * spot) : `${formatCompact(total)} ${base}`}
                </td>
                <td className="py-2 pl-3 text-right">
                  {Number.isFinite(e.putCallRatio) ? e.putCallRatio.toFixed(2) : '–'}
                </td>
                <td className="py-2 pr-2 pl-3 text-right">{formatLevel(e.maxPain)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
