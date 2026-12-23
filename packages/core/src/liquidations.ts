import type { Bar, LiquidationBucket, PositionSide } from './types.ts';

/**
 * Estimated liquidation levels.
 *
 * Exchanges do not publish where open positions would be liquidated, so every liquidation heatmap is a model.
 * This one is deliberately simple and fully specified:
 *
 *  1. Positions opened during a bar are its open-interest increase when known, otherwise a share of its volume.
 *  2. They enter across the bar's range (open, close, typical price).
 *  3. Every contract has a long and a short, so both sides get equal notional. The aggressive side is assumed
 *     to use more leverage, so taker flow shifts its weight toward the higher tiers.
 *  4. Each tier is liquidated at entry × (1 ∓ (1/leverage − maintenance margin)).
 *  5. A level disappears once price trades through it, and decays as positions are closed voluntarily.
 */

export interface LeverageTier {
  leverage: number;
  weight: number;
}

/** Middle-heavy mix. Weights need not sum to 1; they are normalized. */
export const DEFAULT_TIERS: readonly LeverageTier[] = [
  { leverage: 5, weight: 0.12 },
  { leverage: 10, weight: 0.28 },
  { leverage: 25, weight: 0.3 },
  { leverage: 50, weight: 0.2 },
  { leverage: 100, weight: 0.1 },
];

export interface LiquidationModelOptions {
  tiers?: readonly LeverageTier[];
  maintenanceMargin?: number;
  /** Bars for a level to lose half its size without being hit. */
  halfLifeBars?: number;
  /** Share of a bar's volume assumed to open new positions when OI is unknown. */
  volumeShare?: number;
  /** Rows in the price lattice. */
  rows?: number;
  /**
   * Row height. Sets the number of rows instead of the other way round and lines rows up with whole multiples of
   * itself, so the lattice does not shift when the range grows.
   */
  step?: number;
  /** Lattice padding beyond the traded range, as a fraction of price. */
  padding?: number;
}

export interface LiquidationField {
  /** Lowest price of row 0. */
  priceMin: number;
  rowStep: number;
  rows: number;
  times: number[];
  /** Column-major: `values[col * rows + row]`, USD notional outstanding at the end of the bar. */
  values: Float32Array;
  max: number;
}

export interface LiquidationMapRow {
  price: number;
  side: PositionSide;
  /** USD by tier, same order as `tiers`. */
  byTier: number[];
  total: number;
}

export interface LiquidationMap {
  price: number;
  tiers: readonly LeverageTier[];
  rows: LiquidationMapRow[];
}

/** Price at which an isolated position is force-closed. */
export function liquidationPrice(
  entry: number,
  leverage: number,
  side: PositionSide,
  maintenanceMargin = 0.005,
): number {
  const d = Math.max(0, 1 / leverage - maintenanceMargin);
  return side === 'long' ? entry * (1 - d) : entry * (1 + d);
}

const MAX_ROWS = 800;

interface ModelState {
  priceMin: number;
  step: number;
  rows: number;
  tiers: readonly LeverageTier[];
  /** One Float64Array per tier and side, so the map view can break levels down by leverage. */
  long: Float64Array[];
  short: Float64Array[];
}

function run(
  bars: readonly Bar[],
  openInterest: readonly (number | null)[] | null,
  opts: LiquidationModelOptions,
  onBar?: (state: ModelState, index: number) => void,
): ModelState {
  const tiers = opts.tiers ?? DEFAULT_TIERS;
  const mm = opts.maintenanceMargin ?? 0.005;
  const decay = 0.5 ** (1 / (opts.halfLifeBars ?? 96));
  const share = opts.volumeShare ?? 0.12;
  const pad = opts.padding ?? 0.06;

  let lo = Number.POSITIVE_INFINITY;
  let hi = 0;
  for (const b of bars) {
    lo = Math.min(lo, b.low);
    hi = Math.max(hi, b.high);
  }
  const top = hi * (1 + pad);
  let priceMin = lo * (1 - pad);
  let rows = opts.rows ?? 240;
  let step = (top - priceMin) / rows;
  if (opts.step) {
    step = Math.max(opts.step, (top - priceMin) / MAX_ROWS);
    priceMin = Math.floor(priceMin / step) * step;
    rows = Math.ceil((top - priceMin) / step);
  }
  const alloc = () => tiers.map(() => new Float64Array(rows));
  const state: ModelState = { priceMin, step, rows, tiers, long: alloc(), short: alloc() };
  const rowOf = (p: number) => Math.floor((p - priceMin) / step);
  const meanLeverage =
    tiers.reduce((s, t) => s + t.weight * Math.log(t.leverage), 0) / tiers.reduce((s, t) => s + t.weight, 0);

  /** Normalized tier weights, tilted toward high leverage for the aggressive side. */
  const weights = (tilt: number): number[] => {
    const w = tiers.map((t) => t.weight * Math.exp(tilt * (Math.log(t.leverage) - meanLeverage)));
    const s = w.reduce((a, b) => a + b, 0);
    return w.map((x) => x / s);
  };

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    const from = Math.max(0, rowOf(b.low));
    const to = Math.min(rows - 1, rowOf(b.high));
    for (const side of [state.long, state.short]) {
      for (const tier of side) {
        for (let r = 0; r < rows; r++) tier[r]! *= decay;
        for (let r = from; r <= to; r++) tier[r] = 0;
      }
    }

    const typical = (b.high + b.low + b.close) / 3;
    const prevOi = i > 0 ? openInterest?.[i - 1] : null;
    const oi = openInterest?.[i];
    const opened =
      oi != null && prevOi != null
        ? Math.max(0, oi - prevOi) + b.volume * typical * share * 0.25
        : b.volume * typical * share;
    if (opened > 0) {
      const buyShare =
        b.takerBuyVolume !== undefined && b.volume > 0
          ? b.takerBuyVolume / b.volume
          : b.close >= b.open
            ? 0.55
            : 0.45;
      const tilt = (buyShare - 0.5) * 2;
      const wl = weights(tilt);
      const ws = weights(-tilt);
      for (const entry of [b.open, typical, b.close]) {
        for (let t = 0; t < tiers.length; t++) {
          const lev = tiers[t]!.leverage;
          const rl = rowOf(liquidationPrice(entry, lev, 'long', mm));
          const rs = rowOf(liquidationPrice(entry, lev, 'short', mm));
          // A level inside the bar's own range would have been hit already.
          if (rl >= 0 && rl < from) state.long[t]![rl]! += (opened / 3) * wl[t]!;
          if (rs < rows && rs > to) state.short[t]![rs]! += (opened / 3) * ws[t]!;
        }
      }
    }
    onBar?.(state, i);
  }
  return state;
}

export function liquidationField(
  bars: readonly Bar[],
  openInterest: readonly (number | null)[] | null = null,
  opts: LiquidationModelOptions = {},
): LiquidationField | null {
  if (bars.length < 2) return null;
  let values = new Float32Array(0);
  let max = 0;
  const s = run(bars, openInterest, opts, (st, i) => {
    const { rows } = st;
    if (!i) values = new Float32Array(bars.length * rows);
    const off = i * rows;
    for (let r = 0; r < rows; r++) {
      let v = 0;
      for (let t = 0; t < st.tiers.length; t++) v += st.long[t]![r]! + st.short[t]![r]!;
      values[off + r] = v;
      // Read back the stored 32-bit value, so value / max can never exceed 1.
      max = Math.max(max, values[off + r]!);
    }
  });
  return { priceMin: s.priceMin, rowStep: s.step, rows: s.rows, times: bars.map((b) => b.time), values, max };
}

/** Levels still standing now, by price and leverage tier. */
export function liquidationMap(
  bars: readonly Bar[],
  openInterest: readonly (number | null)[] | null = null,
  opts: LiquidationModelOptions = {},
): LiquidationMap | null {
  const last = bars[bars.length - 1];
  if (!last || bars.length < 2) return null;
  const s = run(bars, openInterest, { rows: 120, ...opts });
  const out: LiquidationMapRow[] = [];
  for (let r = 0; r < s.rows; r++) {
    const price = s.priceMin + (r + 0.5) * s.step;
    const side: PositionSide = price < last.close ? 'long' : 'short';
    const byTier = (side === 'long' ? s.long : s.short).map((t) => t[r]!);
    const total = byTier.reduce((a, b) => a + b, 0);
    if (total > 0) out.push({ price, side, byTier, total });
  }
  return { price: last.close, tiers: s.tiers, rows: out };
}

export interface LiquidationTotals {
  long: number;
  short: number;
  total: number;
  /** Share of the total that were longs, 0..1. Not a number when nothing was liquidated. */
  longShare: number;
}

/** Adds up what was liquidated from `from` on. */
export function liquidationTotals(
  buckets: readonly LiquidationBucket[],
  from = Number.NEGATIVE_INFINITY,
): LiquidationTotals {
  let long = 0;
  let short = 0;
  for (const b of buckets) {
    if (b.time < from) continue;
    long += b.long;
    short += b.short;
  }
  const total = long + short;
  return { long, short, total, longShare: total ? long / total : Number.NaN };
}
