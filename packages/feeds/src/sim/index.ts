import {
  closesByDay,
  HOUR,
  type Liquidation,
  MINUTE,
  nearBook,
  timeframeMs,
  VENUES,
  type VenueId,
} from '@plumb/core';
import { FeedError } from '../http.ts';
import type { DataApi, DataSource, Emit, Topic, VenueStatus } from '../source.ts';
import { SimMarket } from './market.ts';

export interface SimOptions {
  /** Multiplies how often everything updates. 1 is a normal market; 20 is for measuring performance. */
  stress?: number;
  now?: () => number;
}

/**
 * Simulated markets behind the same interface as live data, for development, tests, demos and offline use.
 * Everything is a function of the clock, so reloads, tabs and timeframes always agree with each other.
 */
export class SimSource implements DataSource {
  readonly mode = 'demo' as const;
  private readonly market = new SimMarket();
  private readonly now: () => number;
  private readonly stress: number;
  private messages = new Map<VenueId, number>();
  private statusAt = Date.now();
  private readonly memo = new Map<string, { at: number; value: unknown }>();
  readonly api: DataApi;

  constructor(o: SimOptions = {}) {
    this.now = o.now ?? Date.now;
    this.stress = Math.max(1, o.stress ?? 1);
    const via = 'Simulated';
    const sourced = <T>(key: string, ttl: number, build: (t: number) => T) => {
      const t = this.now();
      const hit = this.memo.get(key);
      if (hit && t - hit.at < ttl) return { data: hit.value as T, via, asOf: hit.at };
      const data = build(t);
      this.memo.set(key, { at: t, value: data });
      return { data, via, asOf: t };
    };
    const m = this.market;
    const known = (base: string) => {
      if (!m.asset(base)) throw new FeedError('http', `${base} is not part of the simulated market`);
    };
    this.api = {
      instruments: async ({ venue }) => m.instruments().filter((i) => i.venue === venue),
      universe: async () => sourced('universe', 30_000, (t) => m.universe(t)),
      global: async () => sourced('global', 30_000, (t) => m.global(t)),
      derivatives: async () => sourced('derivatives', 2_000, (t) => m.derivatives(t)),
      technicals: async () =>
        sourced('technicals', 60_000, (t) =>
          Object.fromEntries(m.assets.filter((a) => a.a.volatility).map((a) => [a.base, a.technicals(t)])),
        ),
      assetTechnicals: async ({ base }) => {
        known(base);
        return sourced(`technicals:${base}`, 60_000, (t) => m.asset(base)!.technicals(t));
      },
      bars: async ({ key, tf, range }) => {
        const [venue, kind, base] = key.split(':') as [VenueId, 'spot' | 'perp', string];
        known(base);
        return m.bars({ venue, kind, base }, tf, range, this.now());
      },
      dailyCloses: async ({ base }) => {
        known(base);
        return sourced(`closes:${base}`, HOUR, (t) =>
          closesByDay(m.bars({ venue: 'binance', kind: 'spot', base }, '1d', { limit: 5_000 }, t)),
        );
      },
      openInterestHistory: async ({ base, interval, limit }) =>
        m.openInterestHistory(base, timeframeMs(interval), limit, this.now()),
      fundingHistory: async ({ base, days }) => m.fundingHistory(base, days, this.now()),
      longShortHistory: async ({ base, interval, limit }) =>
        m.longShortHistory(base, timeframeMs(interval), limit, this.now()),
      liquidationHistory: async ({ base, interval, limit }) =>
        sourced(`liq:${base}:${interval}:${limit}`, 10_000, (t) =>
          m.liquidationHistory(base, timeframeMs(interval), limit, t),
        ),
      recentLiquidations: async () =>
        sourced('recent', 5_000, (t) => m.liquidations(t - 12 * MINUTE, t).slice(-200)),
      options: async ({ base }) => sourced(`options:${base}`, 5 * MINUTE, (t) => m.options(base, t)),
      fearGreed: async ({ days }) => sourced(`fng:${days}`, HOUR, (t) => m.fearGreed(days, t)),
      // Invented headlines could be mistaken for real ones.
      news: async () => ({ data: [], via: 'Not simulated', asOf: this.now() }),
    };
  }

  private every(ms: number, job: () => void): () => void {
    const timer = setInterval(job, ms / this.stress);
    return () => clearInterval(timer);
  }

  private count(venue: VenueId, n = 1): void {
    this.messages.set(venue, (this.messages.get(venue) ?? 0) + n);
  }

  subscribe<T extends Topic>(topic: T, emit: Emit<T['type']>): () => void {
    const m = this.market;
    switch (topic.type) {
      case 'tickers': {
        const out = emit as Emit<'tickers'>;
        out(m.assets.map((a) => a.ticker(this.now())));
        let turn = 0;
        // Like an exchange feed: most markets report about once a second, the busiest more often.
        return this.every(250, () => {
          const t = this.now();
          turn++;
          const due = m.assets.filter((_, i) => i < 12 || (i + turn) % 4 === 0);
          this.count('binance', due.length);
          out(due.map((a) => a.ticker(t)));
        });
      }
      case 'derivatives': {
        const out = emit as Emit<'derivatives'>;
        out(m.derivatives(this.now()));
        return this.every(3_000, () => out(m.derivatives(this.now())));
      }
      case 'liquidations': {
        const out = emit as Emit<'liquidations'>;
        let from = this.now();
        return this.every(1_000, () => {
          const t = this.now();
          const items: Liquidation[] = m.liquidations(from, t);
          from = t;
          for (const l of items) this.count(l.venue);
          if (items.length) out(items);
        });
      }
      case 'trades': {
        const out = emit as Emit<'trades'>;
        const a = m.asset(topic.base);
        if (!a) return () => {};
        const venues = topic.kind === 'perp' ? a.venues : a.spotVenues;
        const read = (slot: number) =>
          venues.flatMap((v) => a.trades(v, topic.kind, slot)).sort((x, y) => x.time - y.time);
        let slot = Math.floor(this.now() / 250);
        // Enough history to fill a trade list straight away.
        out(Array.from({ length: 80 }, (_, i) => read(slot - 80 + i)).flat());
        return this.every(250, () => {
          const next = Math.floor(this.now() / 250);
          const items = [];
          for (; slot < next; slot++) items.push(...read(slot));
          for (const t of items) this.count(t.venue);
          if (items.length) out(items);
        });
      }
      case 'book': {
        const out = emit as Emit<'book'>;
        const a = m.asset(topic.base);
        if (!a) return () => {};
        const all = topic.kind === 'perp' ? a.venues : a.spotVenues;
        const venues = topic.venue === 'all' ? all : all.filter((v) => v === topic.venue);
        if (!venues.length) return () => {};
        // A hundred wide rows reach past one percent, however fine the steps on screen are.
        const wide = 10 ** Math.ceil(Math.log10(a.price(this.now()) * 1e-4));
        const read = () => {
          const t = this.now();
          const near = nearBook(a.book(venues, topic.kind, t, wide, 100)) ?? undefined;
          return { ...a.book(venues, topic.kind, t, topic.step, topic.depth), near };
        };
        out(read);
        return this.every(100, () => {
          for (const v of venues) this.count(v);
          out(read);
        });
      }
      case 'bar': {
        const out = emit as Emit<'bar'>;
        const [venue, kind, base] = topic.key.split(':') as [VenueId, 'spot' | 'perp', string];
        if (!m.asset(base)) return () => {};
        let last = m.bars({ venue, kind, base }, topic.tf, { limit: 1 }, this.now())[0];
        return this.every(250, () => {
          const bars = m.bars({ venue, kind, base }, topic.tf, { limit: 2 }, this.now());
          const bar = bars[bars.length - 1]!;
          // The path is sampled, so carry extremes already shown for this bar.
          if (last && last.time === bar.time) {
            bar.high = Math.max(bar.high, last.high);
            bar.low = Math.min(bar.low, last.low);
            out([bar]);
          } else out(bars);
          last = bar;
          this.count(venue);
        });
      }
    }
  }

  status(): VenueStatus[] {
    const seconds = Math.max(0.001, (Date.now() - this.statusAt) / 1000);
    this.statusAt = Date.now();
    const out = VENUES.map(
      (venue): VenueStatus => ({
        venue,
        state: 'live',
        messagesPerSecond: (this.messages.get(venue) ?? 0) / seconds,
      }),
    );
    this.messages = new Map();
    return out;
  }

  nudge(): void {}
  close(): void {}
}

export { type SimAsset, SimMarket } from './market.ts';
