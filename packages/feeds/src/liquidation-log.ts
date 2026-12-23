import { HOUR, type Liquidation, type LiquidationBucket, MINUTE, timeframeMs } from '@plumb/core';
import type { HistoryInterval } from './venues/types.ts';

/**
 * Exchanges stream liquidations but offer no history, so whoever wants one has to record it. This keeps recent
 * events verbatim and rolls everything into five-minute buckets per asset. The browser runs one for the
 * session; the server runs one permanently and stores the buckets.
 *
 * Computers sleep and connections drop. So it also notes when it was listening, and leaves out the rest: an hour
 * that nobody recorded must not read as a calm one.
 */
export class LiquidationLog {
  static readonly BUCKET = 5 * MINUTE;
  /** Stands where the asset would: it has a bucket, always empty, for each five minutes with an exchange connected. */
  static readonly LISTENING = '';
  /** Older than this when it arrives, an event is no news. OKX sends some of them hours late. */
  static readonly LATE = 15 * MINUTE;
  private readonly items: Liquidation[] = [];
  /** In the order they came, so the oldest are forgotten first. */
  private readonly seen = new Set<string>();
  /** base → bucket time → totals. */
  private readonly buckets = new Map<string, Map<number, LiquidationBucket>>();
  /** When recording began. */
  since: number | null = null;
  private readonly unsaved = new Set<string>();

  private readonly maxItems: number;
  private readonly keepMs: number;

  constructor(maxItems = 2_000, keepMs = 31 * 24 * HOUR) {
    this.maxItems = maxItems;
    this.keepMs = keepMs;
  }

  /** Notes that an exchange is connected. Whoever listens says so at least once per bucket. */
  listen(now = Date.now()): void {
    this.since ??= now;
    const time = bucketOf(now);
    if (this.listened(time)) return;
    this.count(LiquidationLog.LISTENING, { time, long: 0, short: 0 });
    this.unsaved.add(`${LiquidationLog.LISTENING}|${time}`);
  }

  private listened(bucket: number): boolean {
    return this.buckets.get(LiquidationLog.LISTENING)?.has(bucket) ?? false;
  }

  /**
   * Adds each event to the time it happened, unless nobody was listening then: a few late reports would make those
   * hours look complete. Returns what just happened and was not known, because venues repeat events after a
   * reconnect.
   */
  add(items: readonly Liquidation[], now = Date.now()): Liquidation[] {
    const news: Liquidation[] = [];
    if (items.length) this.listen(now);
    for (const l of items) {
      if (this.seen.has(l.id) || !(l.notional > 0)) continue;
      this.seen.add(l.id);
      if (now - l.time <= LiquidationLog.LATE) news.push(l);
      const time = bucketOf(l.time);
      if (!this.listened(time)) continue;
      this.count(l.base, {
        time,
        long: l.side === 'long' ? l.notional : 0,
        short: l.side === 'short' ? l.notional : 0,
      });
      this.unsaved.add(`${l.base}|${time}`);
    }
    this.items.push(...news);
    this.items.splice(0, this.items.length - this.maxItems);
    for (const id of this.seen) {
      if (this.seen.size <= this.maxItems) break;
      this.seen.delete(id);
    }
    return news;
  }

  /** Adds stored totals back in, e.g. after a server restart. */
  merge(base: string, b: LiquidationBucket): void {
    this.count(base, b);
    this.since = Math.min(this.since ?? b.time, b.time);
  }

  private count(base: string, b: LiquidationBucket): void {
    let m = this.buckets.get(base);
    if (!m) {
      m = new Map();
      this.buckets.set(base, m);
    }
    const cur = m.get(b.time);
    if (cur) {
      cur.long += b.long;
      cur.short += b.short;
    } else {
      m.set(b.time, { ...b });
      // Nearly in the order of time, so the first key is as good as the oldest.
      const oldest = m.keys().next().value!;
      if (b.time - oldest > this.keepMs) m.delete(oldest);
    }
  }

  /** Totals that changed since the last call, for whoever stores them. */
  takeUnsaved(): { base: string; bucket: LiquidationBucket }[] {
    const out = [...this.unsaved].flatMap((key) => {
      const at = key.lastIndexOf('|');
      const base = key.slice(0, at);
      const bucket = this.buckets.get(base)?.get(Number(key.slice(at + 1)));
      return bucket ? [{ base, bucket: { ...bucket } }] : [];
    });
    this.unsaved.clear();
    return out;
  }

  clear(): void {
    this.items.length = 0;
    this.seen.clear();
    this.buckets.clear();
    this.unsaved.clear();
    this.since = null;
  }

  recent(n: number): Liquidation[] {
    return this.items.slice(-n);
  }

  /** Totals per interval, oldest first, without those in which nobody was listening. */
  history(
    base: string | null,
    interval: HistoryInterval,
    limit: number,
    now = Date.now(),
  ): LiquidationBucket[] {
    const ms = timeframeMs(interval);
    const startOf = (t: number) => Math.floor(t / ms) * ms;
    const first = startOf(now) - (limit - 1) * ms;
    const rows = new Map<number, LiquidationBucket>();
    for (const t of this.buckets.get(LiquidationLog.LISTENING)?.keys() ?? []) {
      const time = startOf(t);
      if (time >= first && !rows.has(time)) rows.set(time, { time, long: 0, short: 0 });
    }
    for (const m of base === null ? this.buckets.values() : [this.buckets.get(base)])
      for (const b of m?.values() ?? []) {
        const row = rows.get(startOf(b.time));
        if (!row) continue;
        row.long += b.long;
        row.short += b.short;
      }
    return [...rows.values()].sort((a, b) => a.time - b.time);
  }
}

const bucketOf = (t: number): number => Math.floor(t / LiquidationLog.BUCKET) * LiquidationLog.BUCKET;
