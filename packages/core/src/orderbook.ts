import type { BookSnapshot, Level, NearBook, VenueId } from './types.ts';

/** One side of a book, kept sorted best-first so reading the top is free and updates near it are cheap. */
class BookSide {
  readonly prices: number[] = [];
  readonly sizes: number[] = [];
  private readonly descending: boolean;

  constructor(descending: boolean) {
    this.descending = descending;
  }

  private index(price: number): number {
    let lo = 0;
    let hi = this.prices.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const before = this.descending ? this.prices[mid]! > price : this.prices[mid]! < price;
      if (before) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  set(price: number, size: number): void {
    const i = this.index(price);
    const exists = this.prices[i] === price;
    if (size <= 0) {
      if (exists) {
        this.prices.splice(i, 1);
        this.sizes.splice(i, 1);
      }
    } else if (exists) this.sizes[i] = size;
    else {
      this.prices.splice(i, 0, price);
      this.sizes.splice(i, 0, size);
    }
  }

  clear(): void {
    this.prices.length = 0;
    this.sizes.length = 0;
  }

  truncate(n: number): void {
    if (this.prices.length > n) {
      this.prices.length = n;
      this.sizes.length = n;
    }
  }

  top(n: number): Level[] {
    const out: Level[] = [];
    for (let i = 0; i < Math.min(n, this.prices.length); i++) out.push([this.prices[i]!, this.sizes[i]!]);
    return out;
  }
}

/** A level-2 book built from a snapshot plus size-replacing deltas. */
export class OrderBook {
  private readonly bidSide = new BookSide(true);
  private readonly askSide = new BookSide(false);
  time = 0;

  readonly venue: VenueId;
  /** Levels kept per side. Deltas far from the touch would otherwise accumulate forever. */
  private readonly maxDepth: number;

  constructor(venue: VenueId, maxDepth = 2000) {
    this.venue = venue;
    this.maxDepth = maxDepth;
  }

  snapshot(bids: readonly Level[], asks: readonly Level[], time: number): void {
    this.bidSide.clear();
    this.askSide.clear();
    this.apply(bids, asks, time);
  }

  apply(bids: readonly Level[], asks: readonly Level[], time: number): void {
    for (const [p, s] of bids) this.bidSide.set(p, s);
    for (const [p, s] of asks) this.askSide.set(p, s);
    this.bidSide.truncate(this.maxDepth);
    this.askSide.truncate(this.maxDepth);
    this.time = time;
  }

  /** A crossed book means updates were lost; the caller should resubscribe. */
  get crossed(): boolean {
    const b = this.bidSide.prices[0];
    const a = this.askSide.prices[0];
    return b !== undefined && a !== undefined && b >= a;
  }

  read(depth: number): BookSnapshot {
    return {
      venue: this.venue,
      time: this.time,
      bids: this.bidSide.top(depth),
      asks: this.askSide.top(depth),
    };
  }
}

/**
 * Buckets levels to `step`. Bids round down and asks round up, so a bucket never shows liquidity at a better
 * price than exists. The epsilon keeps 0.3/0.1 from flooring to 2.
 */
export function groupLevels(levels: readonly Level[], step: number, side: 'bid' | 'ask'): Level[] {
  if (!(step > 0)) return [...levels];
  const out: [number, number][] = [];
  for (const [p, s] of levels) {
    const n = side === 'bid' ? Math.floor(p / step + 1e-7) : Math.ceil(p / step - 1e-7);
    const price = Number((n * step).toPrecision(12));
    const last = out[out.length - 1];
    if (last && last[0] === price) last[1] += s;
    else out.push([price, s]);
  }
  return out;
}

/** Orders further from the price than this are rarely meant to trade. */
const NEAR = 0.01;

/**
 * What rests within 1% of the middle price on each side. Exchanges publish a limited number of levels, which often
 * end sooner. Then both sides are measured as far as the shorter one goes, so neither looks heavier for being longer.
 */
export function nearBook({ bids, asks }: Pick<BookSnapshot, 'bids' | 'asks'>): NearBook | null {
  if (!bids.length || !asks.length) return null;
  const mid = (bids[0]![0] + asks[0]![0]) / 2;
  const within = Math.min(NEAR, 1 - bids[bids.length - 1]![0] / mid, asks[asks.length - 1]![0] / mid - 1);
  const sum = (levels: readonly Level[]) => {
    let usd = 0;
    for (const [p, s] of levels) {
      if (Math.abs(p / mid - 1) > within + 1e-9) break;
      usd += p * s;
    }
    return usd;
  };
  return { within, bids: sum(bids), asks: sum(asks) };
}

/** Combines venues into one book. Levels at the same bucket add up. */
export function mergeBooks(books: readonly BookSnapshot[], step: number, depth: number): BookSnapshot {
  const merge = (side: 'bid' | 'ask'): Level[] => {
    const acc = new Map<number, number>();
    for (const b of books) {
      for (const [p, s] of groupLevels(side === 'bid' ? b.bids : b.asks, step, side))
        acc.set(p, (acc.get(p) ?? 0) + s);
    }
    return [...acc].sort((x, y) => (side === 'bid' ? y[0] - x[0] : x[0] - y[0])).slice(0, depth);
  };
  const bid = Math.max(...books.map((b) => b.best?.[0] ?? b.bids[0]?.[0] ?? Number.NEGATIVE_INFINITY));
  const ask = Math.min(...books.map((b) => b.best?.[1] ?? b.asks[0]?.[0] ?? Number.POSITIVE_INFINITY));
  // Each exchange is measured as far as its own book goes. One with few levels must not hide the depth of the others.
  const near = books.flatMap((b) => b.near ?? nearBook(b) ?? []);
  return {
    venue: 'all',
    time: Math.max(0, ...books.map((b) => b.time)),
    bids: merge('bid'),
    asks: merge('ask'),
    ...(Number.isFinite(bid) && Number.isFinite(ask) ? { best: [bid, ask] as const } : {}),
    ...(near.length && {
      near: {
        within: Math.max(...near.map((n) => n.within)),
        bids: near.reduce((s, n) => s + n.bids, 0),
        asks: near.reduce((s, n) => s + n.asks, 0),
      },
    }),
  };
}

export interface BookStats {
  mid: number;
  spread: number;
  spreadBps: number;
  /** Bids as a share of what rests near the price, and how far from the price that was measured. */
  bidShare: number;
  within: number;
}

export function bookStats(book: BookSnapshot): BookStats | null {
  const near = book.near ?? nearBook(book);
  const bid = book.best?.[0] ?? book.bids[0]?.[0];
  const ask = book.best?.[1] ?? book.asks[0]?.[0];
  if (!near || bid === undefined || ask === undefined) return null;
  const mid = (bid + ask) / 2;
  const total = near.bids + near.asks;
  return {
    mid,
    spread: ask - bid,
    spreadBps: ((ask - bid) / mid) * 10_000,
    bidShare: total ? near.bids / total : 0.5,
    within: near.within,
  };
}

/** Average price for taking `size` from one side, or null when the visible book is too thin. */
export function sweepPrice(levels: readonly Level[], size: number): number | null {
  if (!(size > 0)) return null;
  let left = size;
  let cost = 0;
  for (const [p, s] of levels) {
    const take = Math.min(left, s);
    cost += take * p;
    left -= take;
    if (left <= size * 1e-12) return cost / size;
  }
  return null;
}

/** Bucket sizes to offer for a book, from the exchange tick upward. */
export function groupingSteps(tick: number, price: number): number[] {
  const steps: number[] = [];
  const max = price * 0.002;
  let s = tick;
  while (steps.length < 6 && (s <= max || steps.length < 3)) {
    steps.push(Number(s.toPrecision(6)));
    const lead = Math.round(s / 10 ** Math.floor(Math.log10(s) + 1e-9));
    s *= lead === 1 || lead === 5 ? (lead === 1 ? 5 : 2) : 10 / lead;
  }
  return steps;
}
