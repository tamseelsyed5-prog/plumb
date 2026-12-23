import { DAY } from './timeframes.ts';
import type { Bar } from './types.ts';

export interface Transaction {
  id: string;
  base: string;
  type: 'buy' | 'sell' | 'transfer-in' | 'transfer-out';
  quantity: number;
  /** USD per unit. For transfers in, the value to use as cost basis. */
  price: number;
  /** USD. */
  fee: number;
  time: number;
  note?: string;
}

export interface Holding {
  base: string;
  quantity: number;
  averageCost: number;
  costBasis: number;
  price: number | null;
  value: number | null;
  unrealized: number | null;
  unrealizedPct: number | null;
  realized: number;
  /** Share of the priced portfolio, 0..1. */
  weight: number;
}

export interface PortfolioSummary {
  holdings: Holding[];
  value: number;
  costBasis: number;
  unrealized: number;
  realized: number;
  /** Change over 24 h from price moves alone. */
  change24h: number;
  change24hPct: number;
  /** Assets held but without a price. Shown so the total is never silently short. */
  unpriced: string[];
}

interface Lot {
  quantity: number;
  cost: number;
  realized: number;
}

const EPS = 1e-12;

/** Average-cost accounting. Selling or moving out more than is held closes the position at zero. */
function replay(txs: readonly Transaction[], until = Number.POSITIVE_INFINITY): Map<string, Lot> {
  const lots = new Map<string, Lot>();
  for (const tx of [...txs].sort((a, b) => a.time - b.time)) {
    if (tx.time > until) break;
    const lot = lots.get(tx.base) ?? { quantity: 0, cost: 0, realized: 0 };
    lots.set(tx.base, lot);
    if (tx.type === 'buy' || tx.type === 'transfer-in') {
      lot.quantity += tx.quantity;
      lot.cost += tx.quantity * tx.price + tx.fee;
    } else {
      const q = Math.min(tx.quantity, lot.quantity);
      const costOut = lot.quantity > EPS ? (lot.cost * q) / lot.quantity : 0;
      if (tx.type === 'sell') lot.realized += q * tx.price - tx.fee - costOut;
      lot.quantity -= q;
      lot.cost -= costOut;
      if (lot.quantity < EPS) {
        lot.quantity = 0;
        lot.cost = 0;
      }
    }
  }
  return lots;
}

/** Quantity held before `time`, used to stop a sale from exceeding the balance. */
export function quantityHeld(
  txs: readonly Transaction[],
  base: string,
  time = Number.POSITIVE_INFINITY,
): number {
  return (
    replay(
      txs.filter((t) => t.base === base),
      time,
    ).get(base)?.quantity ?? 0
  );
}

export function summarize(
  txs: readonly Transaction[],
  quote: (base: string) => { price: number; change24h: number } | null | undefined,
): PortfolioSummary {
  const holdings: Holding[] = [];
  const unpriced: string[] = [];
  let value = 0;
  let previous = 0;
  let costBasis = 0;
  let realized = 0;
  let unrealized = 0;
  for (const [base, lot] of replay(txs)) {
    realized += lot.realized;
    if (lot.quantity <= EPS) continue;
    const q = quote(base);
    const v = q ? lot.quantity * q.price : null;
    if (v === null) unpriced.push(base);
    else {
      value += v;
      previous += v / (1 + (q!.change24h || 0));
      unrealized += v - lot.cost;
    }
    costBasis += lot.cost;
    holdings.push({
      base,
      quantity: lot.quantity,
      averageCost: lot.cost / lot.quantity,
      costBasis: lot.cost,
      price: q?.price ?? null,
      value: v,
      unrealized: v === null ? null : v - lot.cost,
      unrealizedPct: v === null || lot.cost <= 0 ? null : v / lot.cost - 1,
      realized: lot.realized,
      weight: 0,
    });
  }
  for (const h of holdings) h.weight = value && h.value !== null ? h.value / value : 0;
  holdings.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  return {
    holdings,
    value,
    costBasis,
    unrealized,
    realized,
    change24h: value - previous,
    change24hPct: previous ? value / previous - 1 : 0,
    unpriced,
  };
}

export interface PerformancePoint {
  time: number;
  value: number;
  /** Money put in minus money taken out, so the gap to `value` is profit. */
  invested: number;
}

/**
 * Daily portfolio value from daily closes. Days without a bar reuse the last known close, and days before the
 * first bar use the price of the latest transaction, so an asset with short history never looks like a loss.
 */
export function performance(
  txs: readonly Transaction[],
  dailyBars: ReadonlyMap<string, readonly Bar[]>,
  from: number,
  to: number,
): PerformancePoint[] {
  const sorted = [...txs].sort((a, b) => a.time - b.time);
  const cursors = new Map<string, { i: number; close: number | null }>();
  const qty = new Map<string, number>();
  const paid = new Map<string, number>();
  const out: PerformancePoint[] = [];
  let ti = 0;
  let invested = 0;
  for (let day = Math.floor(from / DAY) * DAY; day <= to; day += DAY) {
    const dayEnd = day + DAY;
    while (ti < sorted.length && sorted[ti]!.time < dayEnd) {
      const tx = sorted[ti++]!;
      const held = qty.get(tx.base) ?? 0;
      const incoming = tx.type === 'buy' || tx.type === 'transfer-in';
      const q = incoming ? tx.quantity : Math.min(tx.quantity, held);
      qty.set(tx.base, incoming ? held + q : held - q);
      invested += incoming ? q * tx.price + tx.fee : -(q * tx.price - tx.fee);
      paid.set(tx.base, tx.price);
    }
    let value = 0;
    for (const [base, q] of qty) {
      if (q <= EPS) continue;
      const bars = dailyBars.get(base) ?? [];
      const c = cursors.get(base) ?? { i: 0, close: null };
      while (c.i < bars.length && bars[c.i]!.time < dayEnd) c.close = bars[c.i++]!.close;
      cursors.set(base, c);
      value += q * (c.close ?? paid.get(base)!);
    }
    out.push({ time: day, value, invested });
  }
  return out;
}
