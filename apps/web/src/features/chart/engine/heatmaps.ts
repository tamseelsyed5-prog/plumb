import { defineHeatmap, type HeatmapColumn, type InputSchema } from '@luxalgo/vela/plugin';
import {
  type BookSnapshot,
  formatCompact,
  formatUsd,
  liquidationField,
  MINUTE,
  PERP_VENUES,
  timeframeMs,
} from '@plumb/core';
import { api, feed } from '../../../lib/feed.ts';
import { asOf, historyInterval, sumSeries } from '../../../lib/series.ts';
import { getAccess } from '../../../lib/session.ts';
import { onTheme, token } from '../../../lib/settings.ts';
import { instrumentOf, timeframeOf } from './markets.ts';
import { seenBars } from './provider.ts';
import { niceStep } from './series.ts';

const ramp = (): string[] => [1, 2, 3, 4, 5].map((i) => token(`--depth-${i}`));
const threshold = (value: number): InputSchema => ({
  key: 'threshold',
  title: 'Hide the smallest',
  type: 'float',
  defval: value,
  min: 0,
  max: 0.95,
  step: 0.05,
  tooltip: 'Share of levels to leave out, starting with the smallest.',
});
const opacity: InputSchema = {
  key: 'opacity',
  title: 'Opacity',
  type: 'float',
  defval: 0.85,
  min: 0.2,
  max: 1,
  step: 0.05,
};

/** The model behind it is documented in `packages/core/src/liquidations.ts`. */
defineHeatmap({
  type: 'plumb.liquidation-levels',
  title: 'Liquidation levels (estimated)',
  shortTitle: 'Est. liquidation levels',
  inputs: [threshold(0.7), opacity],
  isSupported: (symbol) =>
    getAccess().features['chart.liquidation-levels'] && instrumentOf(symbol) !== undefined,
  view: (inputs) => ({
    extendLast: true,
    opacity: inputs.opacity as number,
    format: (v) => formatUsd(v),
    colorbar: { title: 'Estimated, USD' },
    hover: 'readout',
    scale: { palette: ramp(), transform: 'sqrt', robust: [inputs.threshold as number, 0.998], below: 'hide' },
  }),
  source(ctx) {
    const market = instrumentOf(ctx.symbol);
    const tf = timeframeOf(ctx.timeframe);
    if (!market || !tf) return;
    /** A full pass over the chart's history takes a few milliseconds: fine for a new candle, a waste on every tick. */
    const EVERY_MS = 3_000;
    let interest: { time: number; value: number }[] | null = null;
    let shape = '';
    let drawn = 0;
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const bars = ctx.bars();
      const end = bars[bars.length - 1];
      if (bars.length < 2 || !end) return;
      last = performance.now();
      drawn = end.time;
      const seen = seenBars(market.key, tf);
      const known = bars.map((b) => seen?.get(b.time) ?? { ...b, volume: b.volume ?? 0 });
      const oi =
        interest &&
        asOf(
          interest,
          bars.map((b) => b.time),
          timeframeMs(tf),
        );
      const field = liquidationField(known, oi, { step: niceStep(end.close * 0.0025), padding: 0.08 });
      if (!field) return;
      const { rows, rowStep, priceMin } = field;
      const column = (i: number): HeatmapColumn => ({
        time: field.times[i]!,
        from: priceMin + rowStep / 2,
        values: field.values.subarray(i * rows, (i + 1) * rows),
      });
      const next = `${rowStep}|${priceMin}|${rows}|${field.times[0]}|${bars.length}|${interest?.length}`;
      if (next === shape) ctx.grid.add(column(bars.length - 1));
      else {
        shape = next;
        ctx.grid.setRows({ step: rowStep });
        ctx.grid.set(field.times.map((_, i) => column(i)));
      }
      ctx.setStatus('live');
    };
    const soon = () => {
      if (ctx.bars().at(-1)?.time !== drawn) return run();
      if (timer) return;
      timer = setTimeout(
        () => {
          timer = undefined;
          run();
        },
        Math.max(0, last + EVERY_MS - performance.now()),
      );
    };
    const offTheme = onTheme(() => ctx.setView({ scale: { palette: ramp() } }));
    let stopped = false;
    api.openInterestHistory({ base: market.base, interval: historyInterval(tf), limit: 500 }).then(
      (all) => {
        if (stopped) return;
        interest = sumSeries(all.map((v) => v.points));
        run();
      },
      () => {},
    );
    run();
    return {
      onBars: soon,
      suspend: () => clearTimeout(timer),
      resume: run,
      stop() {
        stopped = true;
        clearTimeout(timer);
        offTheme();
      },
    };
  },
});

const SECONDS: Record<string, number> = {
  '1 second': 1_000,
  '5 seconds': 5_000,
  '15 seconds': 15_000,
  '1 minute': MINUTE,
};

/** Resting orders over time. Exchanges publish no history of their books, so it records from the moment it is added. */
defineHeatmap({
  type: 'plumb.book-heatmap',
  title: 'Order book heatmap',
  shortTitle: 'Book heatmap, from now on',
  inputs: [
    {
      key: 'every',
      title: 'Record every',
      type: 'string',
      defval: '5 seconds',
      options: Object.keys(SECONDS),
    },
    { key: 'merged', title: 'All exchanges', type: 'bool', defval: false },
    threshold(0.4),
    opacity,
  ],
  isSupported: (symbol) => getAccess().features['chart.book-heatmap'] && instrumentOf(symbol) !== undefined,
  grid: (inputs) => ({ bucket: 'sum', maxColumns: 4_000, columnMs: SECONDS[inputs.every as string] }),
  view: (inputs) => ({
    extendLast: true,
    opacity: inputs.opacity as number,
    format: (v) => formatCompact(v),
    colorbar: { title: 'Resting size' },
    hover: 'readout',
    scale: { palette: ramp(), transform: 'sqrt', robust: [inputs.threshold as number, 0.998], below: 'hide' },
  }),
  source(ctx) {
    const market = instrumentOf(ctx.symbol);
    if (!market || !ctx.live) return ctx.setStatus('idle');
    let step = 0;
    let latest: BookSnapshot | null = null;
    let stopFeed: (() => void) | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const record = () => {
      if (!latest) return;
      const every = SECONDS[ctx.inputs.every as string]!;
      const all = [...latest.bids, ...latest.asks];
      ctx.grid.add({
        time: Math.floor(Date.now() / every) * every,
        prices: all.map((l) => l[0]),
        sizes: all.map((l) => l[1]),
      });
      ctx.setStatus('live');
    };
    const start = () => {
      const price = ctx.bars().at(-1)?.close;
      if (!price) return;
      if (!step) {
        step = Math.max(market.tickSize, niceStep(price * 0.0002));
        ctx.grid.setRows({ step });
      }
      const merged =
        ctx.inputs.merged === true &&
        market.kind === 'perp' &&
        (PERP_VENUES as readonly string[]).includes(market.venue);
      ctx.setStatus('loading');
      stopFeed = feed.subscribe(
        {
          type: 'book',
          base: market.base,
          kind: market.kind,
          venue: merged ? 'all' : market.venue,
          step,
          depth: 400,
        },
        (b) => {
          const first = !latest;
          latest = b;
          if (first) record();
        },
      );
      timer = setInterval(record, SECONDS[ctx.inputs.every as string]);
    };
    const pause = () => {
      stopFeed?.();
      stopFeed = undefined;
      clearInterval(timer);
    };
    const offTheme = onTheme(() => ctx.setView({ scale: { palette: ramp() } }));
    start();
    return {
      onBars() {
        if (!stopFeed) start();
      },
      onInputs() {
        pause();
        latest = null;
        ctx.grid.clear();
        start();
      },
      suspend: pause,
      resume: start,
      stop() {
        pause();
        offTheme();
      },
    };
  },
});
