import type { AssetDerivatives } from './derivatives.ts';
import { formatFunding, formatPercent, formatUsd, formatUsdPrice } from './format.ts';
import { HOUR, MINUTE } from './timeframes.ts';
import type { AssetTick, Liquidation } from './types.ts';
import { VENUE_NAMES } from './types.ts';

export type MarketEventKind =
  'liquidation' | 'price-move' | 'funding-flip' | 'funding-extreme' | 'oi-surge' | 'news';

/** An entry in the Pulse feed. Derived from market data, so it needs no editorial source. */
export interface MarketEvent {
  id: string;
  time: number;
  kind: MarketEventKind;
  base: string | null;
  title: string;
  detail: string;
  /** Colors the marker: direction of the pressure, not a judgement. */
  tone: 'up' | 'down' | 'neutral';
  /** How far past the reporting threshold it went. 1 only just made it. */
  weight: number;
  url?: string;
}

export interface EventThresholds {
  /** A single liquidation worth reporting, as a floor and as a share of the asset's 24 h futures volume. */
  liquidationFloor: number;
  liquidationShare: number;
  priceMove: number;
  priceWindowMs: number;
  fundingExtreme: number;
  oiChange: number;
  /** Assets with less open interest say little by their funding, and with less daily volume little by their price. */
  openInterestFloor: number;
  volumeFloor: number;
  /** Quiet period per asset and kind, so one move does not produce a wall of entries. */
  cooldownMs: number;
}

export const DEFAULT_THRESHOLDS: EventThresholds = {
  liquidationFloor: 250_000,
  liquidationShare: 0.0004,
  priceMove: 0.02,
  priceWindowMs: 15 * MINUTE,
  fundingExtreme: 0.0005,
  oiChange: 0.04,
  openInterestFloor: 5_000_000,
  volumeFloor: 5_000_000,
  cooldownMs: 30 * MINUTE,
};

interface Sample {
  time: number;
  value: number;
}

/**
 * What a figure was over the last `span`. Takes a sample every `step` and no more, so that a page left open all day
 * does not fill up with them.
 */
class Recent {
  private readonly samples = new Map<string, Sample[]>();
  private readonly span: number;
  private readonly step: number;

  constructor(span: number, step: number) {
    this.span = span;
    this.step = step;
  }

  /** Adds the figure when it is time for one, and returns the oldest that still counts. */
  add(base: string, time: number, value: number): Sample {
    let h = this.samples.get(base);
    if (!h) this.samples.set(base, (h = []));
    if (!h.length || time - h[h.length - 1]!.time >= this.step) h.push({ time, value });
    while (h.length > 1 && time - h[0]!.time > this.span) h.shift();
    return h[0]!;
  }

  /** For tests: how much is kept. */
  get size(): number {
    let n = 0;
    for (const h of this.samples.values()) n += h.length;
    return n;
  }
}

/** Watches ticks, derivatives snapshots and liquidations, and reports the moments that stand out. */
export class EventDetector {
  private readonly prices: Recent;
  private readonly funding = new Map<string, number>();
  private readonly oi = new Recent(HOUR, MINUTE);
  private readonly quiet = new Map<string, number>();
  private readonly futuresVolume = new Map<string, number>();

  private readonly t: EventThresholds;

  constructor(t: EventThresholds = DEFAULT_THRESHOLDS) {
    this.t = t;
    this.prices = new Recent(t.priceWindowMs, 10_000);
  }

  /** How many samples are kept in all. */
  get kept(): number {
    return this.prices.size + this.oi.size;
  }

  private ready(kind: MarketEventKind, base: string, now: number): boolean {
    const key = `${kind}:${base}`;
    if (now - (this.quiet.get(key) ?? Number.NEGATIVE_INFINITY) < this.t.cooldownMs) return false;
    this.quiet.set(key, now);
    return true;
  }

  onTicks(ticks: readonly AssetTick[]): MarketEvent[] {
    const out: MarketEvent[] = [];
    for (const { base, price, time, volume24h } of ticks) {
      if (!(price > 0) || volume24h < this.t.volumeFloor) continue;
      const ref = this.prices.add(base, time, price);
      const move = price / ref.value - 1;
      if (Math.abs(move) >= this.t.priceMove && this.ready('price-move', base, time)) {
        const mins = Math.max(1, Math.round((time - ref.time) / MINUTE));
        out.push({
          id: `move-${base}-${time}`,
          time,
          kind: 'price-move',
          base,
          tone: move > 0 ? 'up' : 'down',
          title: `${base} ${move > 0 ? 'up' : 'down'} ${formatPercent(Math.abs(move), { sign: false })} in ${mins} min`,
          detail: `${formatUsdPrice(ref.value)} to ${formatUsdPrice(price)}`,
          weight: Math.abs(move) / this.t.priceMove,
        });
      }
    }
    return out;
  }

  onDerivatives(rows: readonly AssetDerivatives[], now: number): MarketEvent[] {
    const out: MarketEvent[] = [];
    for (const r of rows) {
      this.futuresVolume.set(r.base, r.volume24h);
      if (!(r.openInterest >= this.t.openInterestFloor)) continue;
      if (Number.isFinite(r.funding8h)) {
        // Only rates clearly on one side of zero are remembered, so hovering around it is not a string of flips.
        const settled = Math.abs(r.funding8h) > 0.00001;
        const prev = this.funding.get(r.base);
        if (settled) this.funding.set(r.base, r.funding8h);
        if (
          settled &&
          prev !== undefined &&
          prev > 0 !== r.funding8h > 0 &&
          this.ready('funding-flip', r.base, now)
        ) {
          const pos = r.funding8h > 0;
          out.push({
            id: `flip-${r.base}-${now}`,
            time: now,
            kind: 'funding-flip',
            base: r.base,
            tone: pos ? 'up' : 'down',
            title: `${r.base} funding turned ${pos ? 'positive' : 'negative'}`,
            detail: `${pos ? 'Longs now pay shorts' : 'Shorts now pay longs'}: ${formatFunding(r.funding8h)} per 8h`,
            weight: 1,
          });
        }
        if (Math.abs(r.funding8h) >= this.t.fundingExtreme && this.ready('funding-extreme', r.base, now)) {
          out.push({
            id: `extreme-${r.base}-${now}`,
            time: now,
            kind: 'funding-extreme',
            base: r.base,
            tone: r.funding8h > 0 ? 'up' : 'down',
            title: `${r.base} funding at ${formatFunding(r.funding8h)} per 8h`,
            detail:
              r.funding8h > 0
                ? 'Longs are paying heavily to stay open'
                : 'Shorts are paying heavily to stay open',
            weight: Math.abs(r.funding8h) / this.t.fundingExtreme,
          });
        }
      }
      const change = r.openInterest / this.oi.add(r.base, now, r.openInterest).value - 1;
      if (Math.abs(change) >= this.t.oiChange && this.ready('oi-surge', r.base, now)) {
        out.push({
          id: `oi-${r.base}-${now}`,
          time: now,
          kind: 'oi-surge',
          base: r.base,
          tone: 'neutral',
          title: `${r.base} open interest ${change > 0 ? 'up' : 'down'} ${formatPercent(Math.abs(change), { sign: false })} within the hour`,
          detail: `Now ${formatUsd(r.openInterest)} across exchanges`,
          weight: Math.abs(change) / this.t.oiChange,
        });
      }
    }
    return out;
  }

  onLiquidations(items: readonly Liquidation[]): MarketEvent[] {
    const out: MarketEvent[] = [];
    for (const l of items) {
      const bar = Math.max(
        this.t.liquidationFloor,
        (this.futuresVolume.get(l.base) ?? 0) * this.t.liquidationShare,
      );
      if (l.notional < bar) continue;
      out.push({
        id: `liq-${l.id}`,
        time: l.time,
        kind: 'liquidation',
        base: l.base,
        // A liquidated long is forced selling.
        tone: l.side === 'long' ? 'down' : 'up',
        title: `${formatUsd(l.notional)} ${l.base} ${l.side} liquidated`,
        detail: `${VENUE_NAMES[l.venue]} at ${formatUsdPrice(l.price)}`,
        weight: l.notional / bar,
      });
    }
    return out;
  }
}
