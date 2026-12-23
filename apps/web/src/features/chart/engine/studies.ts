import {
  type InputSchema,
  type InputValue,
  type LineLikeKind,
  type NativeIndicator,
  type NativeIndicatorContext,
  type NativeIndicatorOutput,
  registerNativeIndicator,
  type SeriesSpec,
  stableSeriesId,
} from '@luxalgo/vela/plugin';
import {
  fundingApr,
  type Instrument,
  type LiquidationBucket,
  MINUTE,
  PERP_VENUES,
  type PerpVenueId,
  type Timeframe,
  type TimeValue,
  timeframeMs,
  VENUE_NAMES,
} from '@plumb/core';
import type { VenueSeries } from '@plumb/feeds';
import { api } from '../../../lib/feed.ts';
import { asOf, historyInterval, intoBars, meanSeries, sumSeries } from '../../../lib/series.ts';
import { onTheme, token } from '../../../lib/settings.ts';
import { instrumentOf, timeframeOf } from './markets.ts';
import { seenBars } from './provider.ts';
import { unitFor } from './series.ts';

type Inputs = Readonly<Record<string, InputValue>>;
interface View<D> {
  market: Instrument;
  tf: Timeframe;
  /** Open time of every bar on the chart. */
  opens: number[];
  data: D | null;
  inputs: Inputs;
}
interface Plot {
  name: string;
  values: (number | null)[];
  color: string;
  colors?: (string | null)[];
  kind?: LineLikeKind;
  width?: number;
}
interface Study<D> {
  type: string;
  title: string;
  inputs?: InputSchema[];
  /** Left out by studies that need nothing beyond the chart's own bars. */
  load?(market: Instrument, tf: Timeframe, inputs: Inputs): Promise<D>;
  refreshMs?: number;
  /** Redraws on every price change instead of once per bar. */
  live?: boolean;
  draw(v: View<D>): { title: string; plots: Plot[]; levels?: number[] };
}

/** Runs a study inside the chart: loads its data, keeps it fresh, and redraws when bars, data, settings or colors change. */
class Runner<D> implements NativeIndicator {
  private readonly study: Study<D>;
  private ctx: NativeIndicatorContext | null = null;
  private inputs: Inputs = {};
  private data: D | null = null;
  private drawn = '';
  private timer: ReturnType<typeof setInterval> | undefined;
  private offTheme: (() => void) | undefined;
  /** Answers that arrive after a change of market or settings are for the old one. */
  private turn = 0;

  constructor(study: Study<D>) {
    this.study = study;
  }

  start(ctx: NativeIndicatorContext, inputs: Record<string, InputValue>): void {
    this.ctx = ctx;
    this.inputs = inputs;
    this.draw(true);
    this.resume();
  }

  resume(): void {
    this.offTheme = onTheme(() => this.draw(true));
    this.fetch();
    if (this.study.load && this.ctx?.live)
      this.timer = setInterval(() => this.fetch(), this.study.refreshMs ?? MINUTE);
  }

  suspend(): void {
    this.turn++;
    clearInterval(this.timer);
    this.offTheme?.();
  }

  stop(): void {
    this.suspend();
    this.ctx = null;
  }

  onBars(): void {
    this.draw(false);
  }
  onViewport(): void {}

  setInputs(inputs: Record<string, InputValue>): void {
    this.inputs = inputs;
    this.data = null;
    this.draw(true);
    this.fetch();
  }

  private fetch(): void {
    const { ctx, study } = this;
    const at = ctx && this.where(ctx);
    if (!ctx || !at) return;
    if (!study.load) {
      ctx.setStatus('live');
      this.draw(true);
      return;
    }
    const turn = ++this.turn;
    if (!this.data) ctx.setStatus('loading');
    study.load(at.market, at.tf, this.inputs).then(
      (data) => {
        if (turn !== this.turn) return;
        this.data = data;
        ctx.setStatus('live');
        this.draw(true);
      },
      () => {
        // What is on screen stays. The next refresh tries again.
        if (turn === this.turn) ctx.setStatus('idle');
      },
    );
  }

  private where(ctx: NativeIndicatorContext) {
    const market = instrumentOf(ctx.symbol);
    const tf = timeframeOf(ctx.timeframe);
    return market && tf ? { market, tf } : null;
  }

  private draw(force: boolean): void {
    const ctx = this.ctx;
    const at = ctx && this.where(ctx);
    if (!ctx || !at) return;
    const bars = ctx.bars();
    if (!bars.length) return;
    const key = `${bars.length}|${bars[0]!.time}|${bars[bars.length - 1]!.time}`;
    if (!force && !this.study.live && key === this.drawn) return;
    this.drawn = key;
    const opens = bars.map((b) => b.time);
    const { title, plots, levels } = this.study.draw({ ...at, opens, data: this.data, inputs: this.inputs });
    const out: NativeIndicatorOutput = {
      title,
      series: plots.map((p): SeriesSpec => {
        const kind = p.kind ?? 'line';
        return {
          id: stableSeriesId({ instanceId: ctx.id, kind, title: p.name, ordinal: 0 }),
          title: p.name,
          paneId: '',
          kind,
          points: opens.map((time, i) => {
            const color = p.colors?.[i];
            return { time, value: p.values[i] ?? null, ...(color ? { color } : {}) };
          }),
          style: {
            color: p.color,
            width: p.width ?? 2,
            lineStyle: 'solid',
            ...(kind === 'columns' ? { base: 0 } : {}),
          },
        };
      }),
      priceLines: (levels ?? []).map((price) => ({
        id: `${ctx.id}-${price}`,
        paneId: '',
        price,
        color: token('--line-strong'),
        lineStyle: 'dashed',
        width: 1,
      })),
    };
    ctx.emit(out);
  }
}

function define<D>(study: Study<D>): void {
  const inputs = study.inputs ?? [];
  registerNativeIndicator({
    type: study.type,
    title: study.title,
    paneHint: 'new',
    overlay: false,
    inputsSchema: () => inputs,
    defaultInputs: () => Object.fromEntries(inputs.map((i) => [i.key, i.defval])),
    create: () => new Runner(study),
    isSupported: (symbol) => instrumentOf(symbol) !== undefined,
  });
}

const THIS = 'Chart exchange';
const ALL = 'All exchanges';
const source: InputSchema = {
  key: 'source',
  title: 'Exchange',
  type: 'string',
  defval: ALL,
  options: [ALL, THIS],
};

/** The series the setting asks for. A spot chart has no futures data of its own, so it always gets the total. */
function pick<T>(
  all: readonly VenueSeries<T>[],
  market: Instrument,
  inputs: Inputs,
): { of: VenueSeries<T>[]; name: string } {
  const some = all.filter((s) => s.points.length);
  const venue = market.venue as PerpVenueId;
  if (inputs.source === THIS && market.kind === 'perp' && PERP_VENUES.includes(venue))
    return { of: some.filter((s) => s.venue === venue), name: VENUE_NAMES[venue] };
  return { of: some, name: some.length === 1 ? VENUE_NAMES[some[0]!.venue] : 'all exchanges' };
}
const nothing = (title: string, opens: number[]) => ({
  title: `${title}: no data for this market`,
  plots: [{ name: title, values: opens.map(() => null), color: token('--ink-3') }],
});

define<VenueSeries<TimeValue>[]>({
  type: 'plumb.open-interest',
  title: 'Open interest',
  inputs: [source],
  load: (m, tf) => api.openInterestHistory({ base: m.base, interval: historyInterval(tf), limit: 500 }),
  draw({ market, tf, opens, data, inputs }) {
    const { of, name } = pick(data ?? [], market, inputs);
    if (data && !of.length) return nothing('Open interest', opens);
    const values = asOf(sumSeries(of.map((s) => s.points)), opens, timeframeMs(tf));
    const unit = unitFor(values);
    return {
      title: data ? `Open interest, ${name}, $${unit.name}` : 'Open interest',
      plots: [
        {
          name: 'Open interest',
          values: values.map((v) => (v === null ? null : v / unit.scale)),
          color: token('--depth-4'),
        },
      ],
    };
  },
});

define<VenueSeries<TimeValue>[]>({
  type: 'plumb.funding',
  title: 'Funding rate',
  inputs: [source],
  refreshMs: 5 * MINUTE,
  load: (m) => api.fundingHistory({ base: m.base, days: 90 }),
  draw({ market, tf, opens, data, inputs }) {
    const { of, name } = pick(data ?? [], market, inputs);
    if (data && !of.length) return nothing('Funding rate', opens);
    // By the year, because the engine rounds to the decimals of the price and an 8-hour rate would read 0.0.
    const values = asOf(meanSeries(of.map((s) => s.points)), opens, timeframeMs(tf)).map((v) =>
      v === null ? null : fundingApr(v, 8) * 100,
    );
    const [up, down] = [token('--up'), token('--down')];
    return {
      title: data ? `Funding, ${name}, % a year` : 'Funding rate',
      plots: [
        {
          name: 'Funding',
          kind: 'columns',
          values,
          color: up,
          colors: values.map((v) => (v !== null && v < 0 ? down : up)),
        },
      ],
    };
  },
});

define<LiquidationBucket[]>({
  type: 'plumb.liquidations',
  title: 'Liquidations',
  refreshMs: 15_000,
  load: async (m, tf) =>
    (await api.liquidationHistory({ base: m.base, interval: historyInterval(tf), limit: 500 })).data,
  draw({ tf, opens, data }) {
    if (timeframeMs(tf) < 5 * MINUTE)
      return { ...nothing('Liquidations', opens), title: 'Liquidations: choose 5 minutes or longer' };
    if (data && !data.length) return nothing('Liquidations', opens);
    const { long, short } = intoBars(data ?? [], opens, tf);
    const unit = unitFor([...long, ...short]);
    return {
      title: data ? `Liquidations, $${unit.name}` : 'Liquidations',
      plots: [
        {
          name: 'Shorts',
          kind: 'columns',
          values: short.map((v) => (v === null ? null : v / unit.scale)),
          color: token('--up'),
        },
        {
          name: 'Longs',
          kind: 'columns',
          values: long.map((v) => (v === null ? null : -v / unit.scale)),
          color: token('--down'),
        },
      ],
    };
  },
});

define<VenueSeries<TimeValue>[]>({
  type: 'plumb.long-short',
  title: 'Accounts long',
  inputs: [source],
  load: async (m, tf) =>
    (await api.longShortHistory({ base: m.base, interval: historyInterval(tf), limit: 500 })).map((s) => ({
      venue: s.venue,
      points: s.points.map((p) => ({ time: p.time, value: p.long * 100 })),
    })),
  draw({ market, tf, opens, data, inputs }) {
    const { of, name } = pick(data ?? [], market, inputs);
    if (data && !of.length) return nothing('Accounts long', opens);
    return {
      title: data ? `Accounts long, ${name}, %` : 'Accounts long',
      plots: [
        {
          name: 'Long',
          values: asOf(meanSeries(of.map((s) => s.points)), opens, timeframeMs(tf)),
          color: token('--depth-4'),
        },
      ],
      levels: [50],
    };
  },
});

const PER_BAR = 'Per bar';
define<never>({
  type: 'plumb.volume-delta',
  title: 'Volume delta',
  live: true,
  inputs: [
    {
      key: 'mode',
      title: 'Show',
      type: 'string',
      defval: 'Running total',
      options: ['Running total', PER_BAR],
    },
  ],
  draw({ market, tf, opens, inputs }) {
    const seen = seenBars(market.key, tf);
    let known = false;
    const each = opens.map((t) => {
      const b = seen?.get(t);
      if (b?.takerBuyVolume === undefined) return null;
      known = true;
      return 2 * b.takerBuyVolume - b.volume;
    });
    if (!known)
      return {
        ...nothing('Volume delta', opens),
        title: `Volume delta: ${VENUE_NAMES[market.venue]} does not publish it`,
      };
    const perBar = inputs.mode === PER_BAR;
    let sum = 0;
    const values = each.map((v) => {
      if (v === null || perBar) return v;
      sum += v;
      return sum;
    });
    const unit = unitFor(values);
    const scaled = values.map((v) => (v === null ? null : v / unit.scale));
    const of = unit.name ? `${unit.name} ${market.base}` : market.base;
    if (!perBar)
      return {
        title: `Cumulative volume delta, ${of}`,
        plots: [{ name: 'Delta', values: scaled, color: token('--depth-4') }],
      };
    const [up, down] = [token('--up'), token('--down')];
    return {
      title: `Volume delta, ${of}`,
      plots: [
        {
          name: 'Delta',
          kind: 'columns',
          values: scaled,
          color: up,
          colors: scaled.map((v) => (v !== null && v < 0 ? down : up)),
        },
      ],
    };
  },
});
