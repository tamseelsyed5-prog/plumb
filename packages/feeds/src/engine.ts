import type { AssetTick, Bar, Liquidation, Trade } from '@plumb/core';
import type { DataSource, Emit, Topic, TopicPayload, TopicType } from './source.ts';

export type Batch = [id: string, payload: TopicPayload[TopicType]][];

/** Most trades and liquidations delivered per batch. Older ones in the same interval would never be seen. */
const MAX_LIST = 200;

interface Pending {
  type: TopicType;
  stop: () => void;
  /** Merged state since the last flush, or null when nothing changed. */
  value: unknown;
}

/**
 * Sits between a data source and the UI. Venues push hundreds of messages a second; people see at most a few
 * frames. The engine merges everything that happened since the last batch and sends one, and only when the
 * receiver has finished with the previous one. If the UI thread stalls, updates collapse instead of piling up.
 */
export class Engine {
  private readonly pending = new Map<string, Pending>();
  private readonly dirty = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;
  private inFlightSince = 0;

  private source: DataSource;
  private readonly post: (batch: Batch) => void;
  private intervalMs: number;

  constructor(source: DataSource, post: (batch: Batch) => void, intervalMs = 100) {
    this.source = source;
    this.post = post;
    this.intervalMs = intervalMs;
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.flush(), this.intervalMs);
  }

  /** Slower while the tab is hidden. Alerts still work; nothing is drawn. */
  setInterval(ms: number): void {
    if (ms === this.intervalMs) return;
    this.intervalMs = ms;
    this.schedule();
  }

  subscribe(id: string, topic: Topic): void {
    if (this.pending.has(id)) return;
    const p: Pending = { type: topic.type, stop: () => {}, value: null };
    this.pending.set(id, p);
    p.stop = this.source.subscribe(topic, ((payload: unknown) => {
      p.value = merge(p.type, p.value, payload);
      this.dirty.add(id);
    }) as Emit<Topic['type']>);
  }

  unsubscribe(id: string): void {
    this.pending.get(id)?.stop();
    this.pending.delete(id);
    this.dirty.delete(id);
  }

  /** The receiver has processed the last batch. */
  ack(): void {
    this.inFlight = false;
  }

  flush(): void {
    if (!this.dirty.size) return;
    // A lost acknowledgement must not stop the feed for good.
    if (this.inFlight && Date.now() - this.inFlightSince < 5_000) return;
    const batch: Batch = [];
    for (const id of this.dirty) {
      const p = this.pending.get(id);
      if (!p) continue;
      const value = read(p.type, p.value);
      p.value = null;
      if (value !== null) batch.push([id, value]);
    }
    this.dirty.clear();
    if (!batch.length) return;
    this.inFlight = true;
    this.inFlightSince = Date.now();
    this.post(batch);
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    for (const p of this.pending.values()) p.stop();
    this.pending.clear();
    this.dirty.clear();
  }
}

function merge(type: TopicType, current: unknown, incoming: unknown): unknown {
  switch (type) {
    case 'tickers': {
      const map = (current as Map<string, AssetTick> | null) ?? new Map<string, AssetTick>();
      for (const t of incoming as AssetTick[]) map.set(t.base, t);
      return map;
    }
    case 'trades':
    case 'liquidations': {
      const list = (current as (Trade | Liquidation)[] | null) ?? [];
      list.push(...(incoming as (Trade | Liquidation)[]));
      return list.length > MAX_LIST ? list.slice(-MAX_LIST) : list;
    }
    case 'bar': {
      // Keep the final state of a bar that closed between two batches.
      const map = (current as Map<number, Bar> | null) ?? new Map<number, Bar>();
      for (const b of incoming as Bar[]) map.set(b.time, b);
      return map;
    }
    default:
      return incoming;
  }
}

function read(type: TopicType, value: unknown): TopicPayload[TopicType] | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'function') return value();
  if (type === 'tickers') return [...(value as Map<string, AssetTick>).values()];
  if (type === 'bar') return [...(value as Map<number, Bar>).values()].sort((a, b) => a.time - b.time);
  return value as TopicPayload[TopicType];
}
