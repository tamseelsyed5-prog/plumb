import {
  type AssetProfile,
  type AssetTick,
  type Bar,
  type BookSnapshot,
  barOpen,
  clamp,
  DAY,
  type DerivativesQuote,
  type GlobalStats,
  HOUR,
  type Instrument,
  isStable,
  type Level,
  type Liquidation,
  type LiquidationBucket,
  type LongShortPoint,
  type MarketKind,
  MINUTE,
  nextBarOpen,
  type OptionQuote,
  PERP_VENUES,
  type PerpVenueId,
  realizedVolatility,
  rsi,
  type Side,
  shapeOf,
  type Technicals,
  type Timeframe,
  type TimeValue,
  type Trade,
  type VenueId,
} from '@plumb/core';
import { catalogEntry } from '../catalog.ts';
import { emptyProfile } from '../live.ts';
import { instrumentKey } from '../venues/types.ts';
import { ANCHOR_TIME, ANCHORS, type Anchor } from './anchors.ts';
import { RandomWalk, rand, seedOf, wander } from './noise.ts';

/** Activity relative to Binance. */
const PERP_SHARE: Record<PerpVenueId, number> = { binance: 1, bybit: 0.56, okx: 0.43, hyperliquid: 0.31 };
const SPOT_SHARE: Partial<Record<VenueId, number>> = { binance: 1, coinbase: 0.55 };
/** Global spot volume over Binance's, so ranked volumes land in a believable range. */
const GLOBAL_VOLUME = 12;
const STABLE_VOLUME: Record<string, number> = { USDT: 42e9, USDC: 7.4e9, USDE: 0.21e9, DAI: 0.12e9 };
const MARKET = new RandomWalk('market');
const BTC_VOLATILITY = ANCHORS[0]!.volatility;
const SETTLEMENT = 8 * HOUR;
/** The finest history there is of simulated liquidations. */
const PART = 5 * MINUTE;
/** Hyperliquid publishes neither past open interest nor account ratios, so simulated data leaves them out too. */
const hasStatistics = (v: PerpVenueId): boolean => v !== 'hyperliquid';
const FIRST_LISTING = Date.UTC(2019, 8, 9);

/** Price step a venue would use for this price. */
export function simTick(price: number): number {
  const e = Math.floor(Math.log10(price));
  return Number((10 ** (e - (price >= 1000 ? 5 : 3))).toPrecision(1));
}

const round = (v: number, step: number) => Number((Math.round(v / step) * step).toPrecision(12));

const marketValues = new Map<number, number>();
/** Every asset needs the same market factor at the same instants, so recent ones are kept. */
function marketAt(t: number): number {
  let v = marketValues.get(t);
  if (v === undefined) {
    if (marketValues.size > 4_000) marketValues.clear();
    v = MARKET.at(t);
    marketValues.set(t, v);
  }
  return v;
}
const MARKET_ZERO = MARKET.at(ANCHOR_TIME);

/** One simulated asset. Every figure is a pure function of time. */
export class SimAsset {
  readonly base: string;
  readonly tick: number;
  readonly venues: PerpVenueId[];
  readonly spotVenues: VenueId[];
  private readonly seed: number;
  private readonly walk: RandomWalk;
  private readonly walkZero: number;
  private readonly own: number;
  private readonly stable: boolean;
  readonly crypto: boolean;
  /** The market whose price stands for the asset, as in live data: the Binance perpetual where there is one. */
  private readonly main: MarketKind;
  /** Where its candles begin. Bitcoin's do when Binance opened its perpetual, the others' some time later. */
  readonly listed: number;
  private day: { minute: number; open: number; high: number; low: number } | null = null;

  readonly a: Anchor;

  constructor(a: Anchor) {
    this.a = a;
    this.base = a.base;
    this.seed = seedOf(a.base);
    this.walk = new RandomWalk(a.base);
    this.walkZero = this.walk.at(ANCHOR_TIME);
    this.stable = isStable(a.base);
    this.tick = this.stable ? 0.0001 : simTick(a.price);
    const shared = Math.abs(a.beta) * BTC_VOLATILITY;
    // What volatility the shared factor does not explain is the asset's own.
    this.own = Math.sqrt(
      Math.max((a.volatility || 0.03) ** 2 - shared ** 2, ((a.volatility || 0.03) * 0.35) ** 2),
    );
    this.crypto = catalogEntry(a.base)?.assetClass === 'crypto';
    this.venues = a.futuresVolume
      ? PERP_VENUES.filter(
          (v) =>
            v === 'binance' ||
            (this.crypto ? a.futuresVolume > 8e6 || rand(this.seed, seedOf(v)) > 0.4 : v !== 'okx'),
        )
      : [];
    this.main = a.futuresVolume ? 'perp' : 'spot';
    this.listed = FIRST_LISTING + (a.base === 'BTC' ? 0 : Math.floor(rand(this.seed, 5) * 1_900) * DAY);
    this.spotVenues = a.spotVolume ? (a.spotVolume > 1e6 ? ['binance', 'coinbase'] : ['binance']) : [];
  }

  log(t: number): number {
    if (this.stable) return 0.0004 * wander(this.seed, t, HOUR);
    if (this.base === 'BTC') return BTC_VOLATILITY * (marketAt(t) - MARKET_ZERO);
    return (
      this.a.beta * BTC_VOLATILITY * (marketAt(t) - MARKET_ZERO) +
      this.own * (this.walk.at(t) - this.walkZero)
    );
  }

  price(t: number): number {
    return this.a.price * Math.exp(this.log(t));
  }

  /** Venues never agree to the cent. */
  private basis(venue: VenueId, kind: MarketKind, t: number): number {
    return (
      0.00015 * wander(this.seed ^ seedOf(venue), t, 40 * MINUTE) +
      (kind === 'perp' ? 0.0003 * wander(this.seed ^ 99, t, 9 * HOUR) : 0)
    );
  }

  venuePrice(venue: VenueId, kind: MarketKind, t: number): number {
    return round(this.price(t) * (1 + (this.stable ? 0 : this.basis(venue, kind, t))), this.tick);
  }

  change(t: number, span: number): number {
    return Math.exp(this.log(t) - this.log(t - span)) - 1;
  }

  /** Move over `span` in standard deviations. */
  private z(t: number, span: number): number {
    if (this.stable) return 0;
    return (this.log(t) - this.log(t - span)) / ((this.a.volatility || 0.03) * Math.sqrt(span / DAY));
  }

  dailyVolume(venue: VenueId, kind: MarketKind): number {
    const jitter = 0.7 + 0.6 * rand(this.seed ^ seedOf(venue), 3);
    return kind === 'perp'
      ? this.a.futuresVolume * (PERP_SHARE[venue as PerpVenueId] ?? 0) * (venue === 'binance' ? 1 : jitter)
      : this.a.spotVolume * (SPOT_SHARE[venue] ?? 0) * (venue === 'binance' ? 1 : jitter);
  }

  ticker(t: number): AssetTick {
    // Each asset recounts its day at its own second, so they never all do it in the same update.
    const minute = Math.floor((t + (this.seed & 63) * 937) / MINUTE);
    const kind = this.main;
    const price = this.venuePrice('binance', kind, t);
    if (this.day?.minute !== minute) {
      let high = price;
      let low = price;
      // From the same candles the chart shows, so the two agree on where the day's extremes were.
      for (let k = 0, open = Math.floor(t / HOUR) * HOUR; k < 24; k++, open -= HOUR) {
        const b = this.bar('binance', kind, '1h', open, t);
        high = Math.max(high, b.high);
        low = Math.min(low, b.low);
      }
      this.day = { minute, open: this.venuePrice('binance', kind, t - DAY), high, low };
    }
    const d = this.day;
    d.high = Math.max(d.high, price);
    d.low = Math.min(d.low, price);
    return {
      base: this.base,
      venue: 'binance',
      kind,
      price,
      change24h: price / d.open - 1,
      high24h: d.high,
      low24h: d.low,
      volume24h: this.dailyVolume('binance', kind) * this.busyness(t),
      time: t,
    };
  }

  private busyness(t: number): number {
    return Math.exp(0.45 * wander(this.seed ^ 1234, t, 1.7 * DAY));
  }

  bar(venue: VenueId, kind: MarketKind, tf: Timeframe, open: number, now: number): Bar {
    const end = nextBarOpen(open, tf);
    const span = end - open;
    const until = Math.min(end, now);
    // The premium over the common price drifts during the bar. Its close is the very price the book and ticker show.
    const from = this.stable ? 0 : this.basis(venue, kind, open);
    const drift = this.stable ? 0 : this.basis(venue, kind, until) - from;
    const o = this.price(open) * (1 + from);
    const c = this.price(until) * (1 + from + drift);
    let high = Math.max(o, c);
    let low = Math.min(o, c);
    const STEPS = 9;
    for (let k = 1; k < STEPS; k++) {
      const at = open + (k * span) / STEPS;
      if (at >= until) break;
      const p = this.price(at) * (1 + from + (drift * (at - open)) / (until - open));
      high = Math.max(high, p);
      low = Math.min(low, p);
    }
    // Extremes between samples, growing as the bar ages so a forming bar's range never shrinks.
    const sd = (this.stable ? 0.0001 : this.a.volatility || 0.03) * Math.sqrt(span / DAY);
    const age = Math.sqrt((until - open) / span);
    const n = Math.floor(open / MINUTE) | 0;
    high *= 1 + 0.3 * sd * age * rand(this.seed ^ 11, n);
    low *= 1 - 0.3 * sd * age * rand(this.seed ^ 12, n);
    const r = Math.log(c / o) / sd;
    const hour = ((open / HOUR) % 24) + span / HOUR / 2;
    const season = span < DAY ? 1 + 0.4 * Math.cos(((hour - 14.5) / 24) * 2 * Math.PI) : 1;
    const activity =
      season *
      this.busyness(open) *
      (0.55 + 0.55 * Math.min(3, Math.abs(r))) *
      (0.75 + 0.5 * rand(this.seed ^ 13, n));
    const volume = ((this.dailyVolume(venue, kind) * (until - open)) / DAY / o) * activity;
    const buyers = clamp(0.5 + 0.13 * Math.tanh(r) + 0.05 * (rand(this.seed ^ 14, n) - 0.5), 0.05, 0.95);
    const p = (v: number) => round(v, this.tick);
    return {
      time: open,
      open: p(o),
      high: p(high),
      low: p(low),
      close: p(c),
      volume,
      takerBuyVolume: volume * buyers,
    };
  }

  // ── Derivatives ──────────────────────────────────────────────────────

  /** USD. */
  openInterest(venue: PerpVenueId, t: number): number {
    const w = (at: number) =>
      0.3 * wander(this.seed ^ 21, at, 11 * DAY) +
      0.13 * wander(this.seed ^ 22 ^ seedOf(venue), at, 1.6 * DAY) +
      0.04 * wander(this.seed ^ 23 ^ seedOf(venue), at, 5 * HOUR);
    const jitter = venue === 'binance' ? 1 : 0.75 + 0.5 * rand(this.seed ^ seedOf(venue), 5);
    // Rallies attract positions and sell-offs clear them.
    const flow = 0.18 * Math.tanh(0.5 * this.z(t, 4 * DAY));
    return (
      this.a.openInterest * PERP_SHARE[venue] * jitter * Math.exp(w(t) - w(ANCHOR_TIME) + flow + this.log(t))
    );
  }

  totalOpenInterest(t: number): number {
    return this.venues.reduce((s, v) => s + this.openInterest(v, t), 0);
  }

  /** Per 8 h. */
  funding(venue: PerpVenueId, t: number): number {
    const wild = rand(this.seed ^ 31, 1) > 0.88 ? 3.5 : 1;
    const scale = clamp((this.a.volatility || 0.03) / 0.03, 0.6, 2.5) * wild;
    const lean =
      0.00011 * Math.tanh(0.7 * this.z(t, 3 * DAY)) + 0.0001 * wander(this.seed ^ 32, t, 2.2 * DAY);
    const venueLean = 0.00006 * wander(this.seed ^ 33 ^ seedOf(venue), t, 1.1 * DAY);
    return clamp(0.00006 + scale * (lean + venueLean), -0.004, 0.004);
  }

  longShare(venue: PerpVenueId, t: number): number {
    const bias = venue === 'binance' ? 0 : 0.08 * (rand(this.seed ^ seedOf(venue), 7) - 0.5);
    return clamp(
      this.a.longShare +
        bias +
        0.05 * wander(this.seed ^ 41 ^ seedOf(venue), t, 1.5 * DAY) -
        0.05 * Math.tanh(0.6 * this.z(t, 2 * DAY)),
      0.15,
      0.88,
    );
  }

  derivatives(t: number): DerivativesQuote[] {
    return this.venues.map((venue) => {
      const mark = this.venuePrice(venue, 'perp', t);
      const hourly = venue === 'hyperliquid';
      const step = hourly ? HOUR : SETTLEMENT;
      return {
        base: this.base,
        venue,
        symbol:
          venue === 'okx'
            ? `${this.base}-USDT-SWAP`
            : venue === 'hyperliquid'
              ? this.base
              : `${this.base}USDT`,
        markPrice: mark,
        indexPrice: round(this.price(t), this.tick),
        openInterest: this.openInterest(venue, t),
        fundingRate: this.funding(venue, t) / (hourly ? 8 : 1),
        fundingIntervalHours: hourly ? 1 : 8,
        nextFundingTime: Math.floor(t / step + 1) * step,
        volume24h: this.dailyVolume(venue, 'perp') * this.busyness(t),
        change24h: this.change(t, DAY),
        time: t,
      };
    });
  }

  // ── Liquidations ─────────────────────────────────────────────────────

  /** Expected liquidations per second in USD, long and short, while the log price went `from` → `to`. */
  private pressure(from: number, to: number, span: number): { long: number; short: number } {
    const z = clamp((to - from) / ((this.a.volatility || 0.03) * Math.sqrt(span / DAY)), -4, 4);
    const perSecond = ((this.a.openInterest * Math.exp(to) * 0.01) / 86_400) * (0.25 + 1.6 * z * z);
    const longs = 0.5 + 0.46 * Math.tanh(-1.2 * z);
    return { long: perSecond * longs, short: perSecond * (1 - longs) };
  }

  private minute = { index: Number.NaN, long: 0, short: 0 };

  /** At most one liquidation per asset per second. */
  liquidation(second: number): Liquidation | null {
    if (!this.venues.length) return null;
    // Pressure changes slowly; working it out once a minute keeps scanning hours of history cheap.
    const index = Math.floor(second / 60);
    if (this.minute.index !== index) {
      const t = index * MINUTE;
      this.minute = { index, ...this.pressure(this.log(t - 15 * MINUTE), this.log(t), 15 * MINUTE) };
    }
    const mean = clamp(Math.sqrt(this.a.openInterest * 2.3) * 0.12, 900, 14_000);
    const perSecond = this.minute.long + this.minute.short;
    if (rand(this.seed ^ 51, second) > perSecond / mean) return null;
    // Hyperliquid does not publish them, so the simulation should not promise any.
    const venues = this.venues.filter((v) => v !== 'hyperliquid');
    const venue = venues[Math.floor(rand(this.seed ^ 52, second) ** 1.6 * venues.length)]!;
    // Pareto sizes: mostly small, now and then enormous.
    const notional = Math.min((mean / 5) * (1 - rand(this.seed ^ 53, second)) ** -0.8, mean * 90);
    return {
      id: `sim-${this.base}-${second}`,
      time: second * 1000 + Math.floor(rand(this.seed ^ 54, second) * 999),
      venue,
      base: this.base,
      side: rand(this.seed ^ 55, second) * perSecond < this.minute.long ? 'long' : 'short',
      price: this.venuePrice(venue, 'perp', second * 1000),
      notional,
    };
  }

  /**
   * Adds this asset's liquidations to `rows`. Every view is cut from the same hours, so a day in quarter
   * hours adds up to the same day in hours.
   */
  addLiquidations(rows: LiquidationBucket[], step: number, now: number): void {
    const first = rows[0]?.time;
    if (first === undefined || !this.venues.length) return;
    let hour = Math.floor(first / HOUR) * HOUR;
    let from = this.log(hour);
    for (; hour < now; hour += HOUR) {
      const to = this.log(hour + HOUR);
      const rate = this.pressure(from, to, HOUR);
      const seconds = 3600 * Math.exp(0.9 * (rand(this.seed ^ 56, hour / HOUR) - 0.5));
      if (step >= HOUR && hour + HOUR <= now) {
        const row = rows[Math.floor((hour - first) / step)]!;
        row.long += rate.long * seconds;
        row.short += rate.short * seconds;
      } else {
        // Shared out over the hour by how hard the price moved in each part of it.
        let price = from;
        const parts = Array.from({ length: HOUR / PART }, (_, i) => {
          const before = price;
          price = this.log(hour + (i + 1) * PART);
          return this.pressure(before, price, PART);
        });
        const all = parts.reduce((s, p) => ({ long: s.long + p.long, short: s.short + p.short }));
        parts.forEach((p, i) => {
          const at = hour + i * PART;
          const seen = seconds * clamp((now - at) / PART, 0, 1);
          const row = rows[Math.floor((at - first) / step)];
          if (!row) return;
          row.long += (rate.long * seen * p.long) / all.long;
          row.short += (rate.short * seen * p.short) / all.short;
        });
      }
      from = to;
    }
  }

  // ── Order flow ───────────────────────────────────────────────────────

  /** Resting size, in coins, between two prices `step` apart at bucket `n`. */
  private resting(
    venue: VenueId,
    kind: MarketKind,
    n: number,
    step: number,
    distance: number,
    t: number,
  ): number {
    const daily = this.dailyVolume(venue, kind) / this.a.price;
    const seed = this.seed ^ seedOf(venue) ^ (kind === 'perp' ? 0 : 0x55aa);
    // Depth thickens away from the touch, then thins out.
    const shape = (0.25 + Math.min(1, distance / 0.004)) * Math.exp(-distance / 0.05);
    const share = step / this.a.price;
    const flicker =
      0.55 + 0.9 * rand(seed ^ n, Math.floor(t / (700 + 1800 * rand(seed, n)) + rand(seed ^ 5, n)));
    // Large orders sit at a few prices for minutes, more often at round ones.
    const isRound = Math.abs((n * step) / (step * 10) - Math.round((n * step) / (step * 10))) < 1e-6;
    const wall =
      rand(seed ^ 61 ^ n, Math.floor(t / (9 * MINUTE))) > (isRound ? 0.82 : 0.965)
        ? 4 + 8 * rand(seed ^ 62, n)
        : 1;
    return daily * share * 2.4 * shape * flicker * wall;
  }

  book(venues: readonly VenueId[], kind: MarketKind, t: number, step: number, depth: number): BookSnapshot {
    const bids = new Map<number, number>();
    const asks = new Map<number, number>();
    let bestBid = 0;
    let bestAsk = Number.POSITIVE_INFINITY;
    for (const v of venues) {
      const mid = this.venuePrice(v, kind, t);
      const half = this.tick * (v === 'binance' ? 0.5 : 1);
      bestBid = Math.max(bestBid, Math.floor((mid - half) / this.tick + 1e-6) * this.tick);
      bestAsk = Math.min(bestAsk, Math.ceil((mid + half) / this.tick - 1e-6) * this.tick);
      const firstBid = Math.floor((mid - half) / step + 1e-9);
      const firstAsk = Math.ceil((mid + half) / step - 1e-9);
      for (let k = 0; k < depth; k++) {
        const b = firstBid - k;
        const a = firstAsk + k;
        const d = (k * step) / mid;
        if (b > 0) bids.set(b, (bids.get(b) ?? 0) + this.resting(v, kind, b, step, d, t));
        asks.set(a, (asks.get(a) ?? 0) + this.resting(v, kind, a, step, d, t));
      }
    }
    const read = (m: Map<number, number>, dir: 1 | -1): Level[] =>
      [...m]
        .sort((x, y) => (x[0] - y[0]) * dir)
        .slice(0, depth)
        .map(([n, s]) => [Number((n * step).toPrecision(12)), s] as const);
    return {
      venue: venues.length === 1 ? venues[0]! : 'all',
      time: t,
      bids: read(bids, -1),
      asks: read(asks, 1),
      best: [round(bestBid, this.tick), round(bestAsk, this.tick)],
    };
  }

  /** Trades in one quarter-second slot on one venue. */
  trades(venue: VenueId, kind: MarketKind, slot: number): Trade[] {
    const seed = this.seed ^ seedOf(venue) ^ (kind === 'perp' ? 71 : 72);
    const t = slot * 250;
    const usd =
      (this.dailyVolume(venue, kind) / 86_400) * 0.25 * (0.4 + 1.2 * rand(seed, Math.floor(slot / 12)));
    const expected = clamp(Math.sqrt(usd / 2_500), 0.03, 5);
    const count = Math.floor(expected + rand(seed ^ 1, slot));
    const out: Trade[] = [];
    const drift = this.log(t) - this.log(t - 4_000);
    for (let k = 0; k < count; k++) {
      const side: Side = rand(seed ^ (2 + k), slot) < 0.5 + 0.35 * Math.tanh(drift * 4_000) ? 'buy' : 'sell';
      const price =
        this.venuePrice(venue, kind, t) +
        (side === 'buy' ? 1 : -1) * this.tick * Math.round(rand(seed ^ (20 + k), slot));
      const notional =
        (usd / Math.max(expected, 0.2)) *
        -Math.log(1 - 0.999 * rand(seed ^ (40 + k), slot)) *
        (rand(seed ^ (60 + k), slot) > 0.97 ? 14 : 1);
      out.push({
        id: `sim-${venue}-${kind}-${this.base}-${slot}-${k}`,
        time: t + k * 7,
        price,
        size: notional / price,
        side,
        venue,
      });
    }
    return out;
  }

  // ── Profile ──────────────────────────────────────────────────────────

  profile(t: number): AssetProfile {
    const c = catalogEntry(this.base);
    const price = this.price(t);
    const supply = c?.circulating ?? null;
    const week = Array.from({ length: 56 }, (_, i) => this.price(t - (55 - i) * 3 * HOUR));
    return {
      ...emptyProfile(this.base),
      price: round(price, this.tick),
      marketCap: supply === null ? null : supply * price,
      fullyDilutedValue: supply === null ? null : (c?.max ?? supply) * price,
      volume24h:
        (STABLE_VOLUME[this.base] ??
          (this.a.spotVolume || this.a.futuresVolume * 0.12) * (supply === null ? 1 : GLOBAL_VOLUME)) *
        this.busyness(t),
      totalSupply: supply,
      change1h: this.change(t, HOUR),
      change24h: this.change(t, DAY),
      change7d: this.change(t, 7 * DAY),
      change30d: this.change(t, 30 * DAY),
      change90d: this.change(t, 90 * DAY),
      change1y: this.change(t, 365 * DAY),
      allTimeHigh: Math.max(this.a.high, price),
      allTimeHighTime: ANCHOR_TIME - Math.floor(40 + 260 * rand(this.seed, 81)) * DAY,
      sparkline: shapeOf(week),
    };
  }

  technicals(t: number): Technicals {
    const closes = (step: number, n: number) =>
      Array.from({ length: n }, (_, i) => this.price(t - (n - 1 - i) * step));
    const last = (xs: number[]) => xs[xs.length - 1]!;
    const days = closes(DAY, 91);
    return {
      rsi1h: last(rsi(closes(HOUR, 90))),
      rsi4h: last(rsi(closes(4 * HOUR, 90))),
      rsi1d: last(rsi(days)),
      volatility30d: realizedVolatility(days.slice(-31), 365),
      change90d: last(days) / days[0]! - 1,
    };
  }
}

export class SimMarket {
  readonly assets = ANCHORS.filter((a) => catalogEntry(a.base)).map((a) => new SimAsset(a));
  private readonly byBase = new Map(this.assets.map((a) => [a.base, a]));

  asset(base: string): SimAsset | undefined {
    return this.byBase.get(base);
  }

  instruments(): Instrument[] {
    return this.assets.flatMap((a) => {
      const make = (venue: VenueId, kind: MarketKind): Instrument => ({
        key: instrumentKey(venue, kind, a.base),
        venue,
        kind,
        symbol: `${a.base}${venue === 'coinbase' || venue === 'hyperliquid' ? 'USD' : 'USDT'}`,
        base: a.base,
        ...(a.crypto ? {} : { assetClass: catalogEntry(a.base)?.assetClass }),
        quote: venue === 'coinbase' || venue === 'hyperliquid' ? 'USD' : 'USDT',
        multiplier: 1,
        contractSize: 1,
        tickSize: a.tick,
      });
      return [...a.spotVenues.map((v) => make(v, 'spot')), ...a.venues.map((v) => make(v, 'perp'))];
    });
  }

  universe(t: number): AssetProfile[] {
    const all = this.assets.map((a) => a.profile(t));
    const ranked = all.filter((a) => a.marketCap !== null).sort((a, b) => b.marketCap! - a.marketCap!);
    ranked.forEach((a, i) => {
      a.rank = i + 1;
    });
    return [...ranked, ...all.filter((a) => a.marketCap === null).sort((a, b) => b.volume24h - a.volume24h)];
  }

  global(t: number): GlobalStats {
    const cap = (at: number) => {
      let total = 0;
      let btc = 0;
      let eth = 0;
      for (const a of this.assets) {
        const s = catalogEntry(a.base)?.circulating;
        if (!s) continue;
        const v = s * a.price(at);
        total += v;
        if (a.base === 'BTC') btc = v;
        if (a.base === 'ETH') eth = v;
      }
      return { total, btc, eth };
    };
    const now = cap(t);
    const before = cap(t - DAY);
    let volume = 0;
    for (const a of this.assets)
      volume +=
        a.profile(t).marketCap === null ? 0 : (STABLE_VOLUME[a.base] ?? a.a.spotVolume * GLOBAL_VOLUME);
    return {
      marketCap: now.total,
      marketCapChange24h: now.total / before.total - 1,
      volume24h: volume,
      btcDominance: now.btc / now.total,
      ethDominance: now.eth / now.total,
      activeAssets: this.assets.length,
      time: t,
    };
  }

  bars(
    inst: { venue: VenueId; kind: MarketKind; base: string },
    tf: Timeframe,
    range: { from?: number; to?: number; limit?: number },
    now: number,
  ): Bar[] {
    const a = this.byBase.get(inst.base);
    if (!a) return [];
    const out: Bar[] = [];
    let t = barOpen(Math.min(range.to ?? now, now), tf);
    const limit = Math.min(range.limit ?? (range.from === undefined ? 500 : 5_000), 5_000);
    const from = Math.max(range.from ?? 0, a.listed);
    while (out.length < limit && t >= from) {
      out.push(a.bar(inst.venue, inst.kind, tf, t, now));
      t = barOpen(t - 1, tf);
    }
    return out.reverse();
  }

  derivatives(t: number): DerivativesQuote[] {
    return this.assets.flatMap((a) => a.derivatives(t));
  }

  series<T>(
    base: string,
    step: number,
    limit: number,
    now: number,
    read: (a: SimAsset, venue: PerpVenueId, t: number) => T,
    publishes: (venue: PerpVenueId) => boolean = () => true,
  ): { venue: PerpVenueId; points: T[] }[] {
    const a = this.byBase.get(base);
    if (!a) return [];
    const end = Math.floor(now / step) * step;
    return a.venues
      .filter((v) => publishes(v))
      .map((venue) => ({
        venue,
        points: Array.from({ length: limit }, (_, i) => read(a, venue, end - (limit - 1 - i) * step)),
      }));
  }

  openInterestHistory(base: string, step: number, limit: number, now: number) {
    return this.series<TimeValue>(
      base,
      step,
      limit,
      now,
      (a, v, time) => ({ time, value: a.openInterest(v, time) }),
      hasStatistics,
    );
  }
  fundingHistory(base: string, days: number, now: number) {
    return this.series<TimeValue>(
      base,
      SETTLEMENT,
      Math.round((days * DAY) / SETTLEMENT),
      now,
      (a, v, time) => ({
        time,
        value: a.funding(v, time),
      }),
    );
  }
  longShortHistory(base: string, step: number, limit: number, now: number) {
    return this.series<LongShortPoint>(
      base,
      step,
      limit,
      now,
      (a, v, time) => ({ time, long: a.longShare(v, time) }),
      hasStatistics,
    );
  }

  liquidationHistory(base: string | null, step: number, limit: number, now: number): LiquidationBucket[] {
    const assets =
      base === null
        ? this.assets.filter((a) => a.venues.length)
        : [this.byBase.get(base)].filter((a) => a !== undefined);
    const end = Math.floor(now / step) * step;
    const rows = Array.from({ length: limit }, (_, i) => ({
      time: end - (limit - 1 - i) * step,
      long: 0,
      short: 0,
    }));
    for (const a of assets) a.addLiquidations(rows, step, now);
    return rows;
  }

  /** Liquidations with a whole-second time in [from, to). */
  liquidations(from: number, to: number): Liquidation[] {
    const out: Liquidation[] = [];
    for (let s = Math.ceil(from / 1000); s * 1000 < to; s++) {
      for (const a of this.assets) {
        const l = a.liquidation(s);
        if (l) out.push(l);
      }
    }
    return out;
  }

  /** 0–100, from how far the market has moved over a month and a week. */
  fearGreed(days: number, now: number): TimeValue[] {
    const btc = this.byBase.get('BTC')!;
    const today = Math.floor(now / DAY) * DAY;
    return Array.from({ length: days }, (_, i) => {
      const time = today - (days - 1 - i) * DAY;
      const month = Math.log(1 + btc.change(time, 30 * DAY)) / (btc.a.volatility * Math.sqrt(30));
      const week = Math.log(1 + btc.change(time, 7 * DAY)) / (btc.a.volatility * Math.sqrt(7));
      return {
        time,
        value: Math.round(
          clamp(
            48 + 30 * Math.tanh(0.75 * month) + 12 * Math.tanh(0.6 * week) + 7 * wander(4242, time, 6 * DAY),
            4,
            96,
          ),
        ),
      };
    });
  }

  options(base: string, now: number): OptionQuote[] {
    const a = this.byBase.get(base);
    if (!a || (base !== 'BTC' && base !== 'ETH')) return [];
    const spot = a.price(now);
    const seed = seedOf(`options-${base}`);
    const unit = base === 'BTC' ? 1000 : 50;
    const today = Math.floor(now / DAY) * DAY;
    const out: OptionQuote[] = [];
    for (let d = 0; d < 300; d++) {
      const day = today + d * DAY;
      const date = new Date(day);
      const expiry = day + 8 * HOUR;
      if (expiry <= now) continue;
      const friday = date.getUTCDay() === 5;
      const monthly = friday && new Date(day + 7 * DAY).getUTCMonth() !== date.getUTCMonth();
      const quarterly = monthly && date.getUTCMonth() % 3 === 2;
      // Dailies for two days, weeklies for a month, monthlies for a quarter, quarterlies after that.
      if (!(d <= 2 || (friday && d <= 28) || (monthly && d <= 95) || quarterly)) continue;
      // Contracts at this expiry. Quarterlies hold the most, and nearer dates more than distant ones.
      const contracts =
        (quarterly ? 95_000 : monthly ? 42_000 : friday ? 15_000 : 3_500) *
        Math.exp(-d / 160) *
        (base === 'ETH' ? 9 : 1);
      const step = unit * (d <= 7 ? 1 : d <= 35 ? 2 : 5);
      const spread = 0.05 + 0.45 * Math.sqrt(d / 365);
      // Positions build up around where the price was when they were opened.
      const middle = spot * (1 + 0.5 * spread * (rand(seed ^ 5, day / DAY) - 0.35));
      const rows: OptionQuote[] = [];
      let total = 0;
      for (
        let k = Math.ceil((middle * Math.exp(-2.6 * spread)) / step);
        k * step <= middle * Math.exp(3 * spread);
        k++
      ) {
        const strike = k * step;
        const x = Math.log(strike / middle) / spread;
        const smile = Math.log(strike / spot) / spread;
        const roundness = strike % (unit * 10) === 0 ? 3.2 : strike % (unit * 5) === 0 ? 2 : 1;
        for (const type of ['call', 'put'] as const) {
          // Calls gather above the market and puts below it.
          const center = type === 'call' ? 0.75 : -0.75;
          const openInterest =
            roundness *
            Math.exp(-((x - center) ** 2) / 1.5) *
            (0.4 + 1.2 * rand(seed ^ (type === 'call' ? 1 : 2), (strike | 0) + (day / DAY) * 7919)) *
            (type === 'put' ? 0.62 : 1);
          total += openInterest;
          rows.push({
            expiry,
            strike,
            type,
            openInterest,
            volume24h: 0,
            markIv: 46 + 9 * smile * smile - 3.5 * smile + 6 * Math.exp(-d / 12),
          });
        }
      }
      for (const r of rows) {
        r.openInterest = Math.round((r.openInterest / total) * contracts * 10) / 10;
        r.volume24h = Math.round(r.openInterest * 0.12 * rand(seed ^ 3, (r.strike | 0) + d) * 10) / 10;
        if (r.openInterest >= 1) out.push(r);
      }
    }
    return out;
  }
}
