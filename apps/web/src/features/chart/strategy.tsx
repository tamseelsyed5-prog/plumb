import {
  type BacktestTrade,
  backtest,
  DAY,
  formatCompact,
  formatMoney,
  formatPercent,
  formatPrice,
  type Instrument,
  STRATEGIES,
  type Timeframe,
  timeframeMs,
} from '@plumb/core';
import { useDeferredValue, useMemo, useState } from 'react';
import { ChartFrame, type TableTwin } from '../../charts/frame.tsx';
import { type Series, TimeChart, timeTable } from '../../charts/time-chart.tsx';
import { useBars } from '../../lib/market.ts';
import { formatTime, useUtc } from '../../lib/time.ts';
import { Field, Segmented, Select, Slider } from '../../ui/controls.tsx';
import { Async, Loading } from '../../ui/feedback.tsx';
import { Signed, Stat } from '../../ui/figure.tsx';
import { Gate } from '../../ui/gate.tsx';

const BARS = 1_500;
const CAPITAL = 10_000;

export function StrategyTest({ market, timeframe }: { market: Instrument; timeframe: Timeframe }) {
  return (
    <Gate feature="backtest">
      <Tester market={market} timeframe={timeframe} />
    </Gate>
  );
}

function Tester({ market, timeframe }: { market: Instrument; timeframe: Timeframe }) {
  const [id, setId] = useState(STRATEGIES[0]!.id);
  const strategy = STRATEGIES.find((s) => s.id === id)!;
  const [values, setValues] = useState<Record<string, number>>({});
  const [direction, setDirection] = useState<'both' | 'long'>('both');
  const params = useMemo(
    () => Object.fromEntries(strategy.params.map((p) => [p.key, values[`${id}.${p.key}`] ?? p.default])),
    [strategy, values, id],
  );
  const bars = useBars(market.key, timeframe, BARS);
  // Dragging a slider stays smooth: the test catches up when there is time.
  const late = useDeferredValue(params);
  const result = useMemo(
    () =>
      bars.data &&
      backtest(bars.data, strategy, late, (365 * DAY) / timeframeMs(timeframe), {
        capital: CAPITAL,
        direction,
      }),
    [bars.data, strategy, late, timeframe, direction],
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-5 py-3 md:grid-cols-[15rem_minmax(0,1fr)]">
      <div className="grid content-start gap-3">
        <Field label="Strategy" hint={strategy.description}>
          {(f) => (
            <Select {...f} className="w-full" value={id} onChange={(e) => setId(e.target.value)}>
              {STRATEGIES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Segmented
          size="sm"
          label="Direction"
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'both', label: 'Long and short' },
            { value: 'long', label: 'Long only' },
          ]}
        />
        {strategy.params.map((p) => (
          <div key={p.key} className="text-xs">
            <div className="flex justify-between">
              <span className="text-ink-2">{p.label}</span>
              <span className="num font-medium">{params[p.key]}</span>
            </div>
            <Slider
              label={p.label}
              value={params[p.key]!}
              min={p.min}
              max={p.max}
              step={p.step}
              onChange={(v) => setValues((s) => ({ ...s, [`${id}.${p.key}`]: v }))}
            />
          </div>
        ))}
      </div>
      <Async query={bars} what="candles" skeleton={<Loading label="Loading candles" className="h-60" />}>
        {(data) =>
          result ? (
            <Outcome
              result={result}
              note={`${data.length.toLocaleString('en-US')} candles of ${timeframe} on ${market.base}. Orders fill at the next open, with 0.05% fees and 0.02% slippage a side. Past results say little about future ones.`}
            />
          ) : (
            <p className="py-10 text-center text-ink-2 text-sm">There are too few candles to test on.</p>
          )
        }
      </Async>
    </div>
  );
}

const money = (v: number) => formatMoney(v);

function Outcome({ result: r, note }: { result: NonNullable<ReturnType<typeof backtest>>; note: string }) {
  const series = useMemo<Series[]>(
    () => [
      {
        id: 'strategy',
        label: 'Strategy',
        color: 'var(--depth-4)',
        points: r.equity.map((e) => ({ time: e.time, value: e.value })),
      },
      {
        id: 'hold',
        label: 'Buy and hold',
        color: 'var(--ink-3)',
        points: r.equity.map((e) => ({ time: e.time, value: e.hold })),
      },
    ],
    [r],
  );
  return (
    <div className="grid min-w-0 gap-4">
      <dl className="grid grid-cols-3 gap-x-6 gap-y-3 sm:grid-cols-6">
        <Stat
          label="Result"
          value={<Signed value={r.netReturn} />}
          note={<>Hold: {formatPercent(r.holdReturn)}</>}
        />
        <Stat label="Largest drop" value={formatPercent(-Math.abs(r.maxDrawdown))} />
        <Stat
          label="Trades"
          value={r.trades.length}
          note={`In the market ${formatPercent(r.exposure, { sign: false, digits: 0 })}`}
        />
        <Stat
          label="Winning"
          value={r.trades.length ? formatPercent(r.winRate, { sign: false, digits: 0 }) : '–'}
        />
        <Stat label="Profit factor" value={formatCompact(r.profitFactor)} />
        <Stat label="Sharpe" value={formatCompact(r.sharpe)} />
      </dl>
      <ChartFrame
        level="h3"
        title={`Value of ${formatMoney(CAPITAL).replace('.00', '')}`}
        legend={series.map((s) => ({ label: s.label, color: s.color, shape: 'line' as const }))}
        table={timeTable(series, money)}
      >
        <TimeChart
          series={series}
          height={200}
          format={money}
          label="Value of the account over time, strategy against buy and hold"
        />
      </ChartFrame>
      <Trades trades={r.trades} />
      <p className="text-ink-3 text-xs">{note}</p>
    </div>
  );
}

function Trades({ trades }: { trades: readonly BacktestTrade[] }) {
  useUtc();
  const twin = (): TableTwin => ({
    head: ['Closed', 'Side', 'Entry', 'Exit', 'Candles', 'Return', 'Profit'],
    rows: trades
      .map((t) => [
        new Date(t.exitTime).toISOString(),
        t.side === 'long' ? 'Long' : 'Short',
        t.entry,
        t.exit,
        t.bars,
        t.return,
        t.pnl,
      ])
      .reverse(),
    show: (v, c) =>
      v === null
        ? '–'
        : c === 0
          ? formatTime(Date.parse(String(v)), 'moment')
          : c === 2 || c === 3
            ? formatPrice(Number(v))
            : c === 5
              ? formatPercent(Number(v))
              : c === 6
                ? formatMoney(Number(v), { sign: true })
                : String(v),
  });
  if (!trades.length) return null;
  const best = Math.max(...trades.map((t) => t.return));
  const worst = Math.min(...trades.map((t) => t.return));
  return (
    <ChartFrame level="h3" title="Trades" table={twin}>
      <p className="num text-ink-2 text-sm">
        Best <Signed value={best} className="font-medium" />, worst{' '}
        <Signed value={worst} className="font-medium" />. Use the table button to list all {trades.length}.
      </p>
    </ChartFrame>
  );
}
