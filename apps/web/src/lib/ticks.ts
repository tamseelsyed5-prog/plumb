import type { AssetTick } from '@plumb/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { feed } from './feed.ts';

type Watcher = (tick: AssetTick, previous: AssetTick | undefined) => void;

/**
 * Latest price of every asset. Components subscribe to a single asset, so a batch of two hundred changes only
 * touches what is on screen and shows one of them.
 */
class TickStore {
  private readonly ticks = new Map<string, AssetTick>();
  private readonly watchers = new Map<string, Set<Watcher>>();
  /** Grows with every batch. */
  version = 0;

  apply(batch: readonly AssetTick[]): void {
    this.version++;
    for (const t of batch) {
      const previous = this.ticks.get(t.base);
      this.ticks.set(t.base, t);
      const set = this.watchers.get(t.base);
      if (set) for (const w of set) w(t, previous);
    }
  }

  get(base: string): AssetTick | undefined {
    return this.ticks.get(base);
  }

  get size(): number {
    return this.ticks.size;
  }

  watch(base: string, cb: Watcher): () => void {
    const set = this.watchers.get(base) ?? new Set();
    this.watchers.set(base, set.add(cb));
    return () => {
      set.delete(cb);
      if (!set.size && this.watchers.get(base) === set) this.watchers.delete(base);
    };
  }

  clear(): void {
    this.ticks.clear();
    this.version++;
  }
}

export const ticks = new TickStore();

/** Started once by the app. Prices are always on, because the top bar, alerts and paper trading need them. */
export function startTicks(): void {
  feed.subscribe({ type: 'tickers' }, (batch) => ticks.apply(batch));
  feed.onMode((s) => {
    // Simulated and real prices must never be compared with each other.
    if (s.mode === null) ticks.clear();
  });
}

/** Re-renders on every change of this asset. Prefer `LivePrice` for plain figures; it skips React entirely. */
export const useTick = (base: string): AssetTick | undefined =>
  useSyncExternalStore(
    (cb) => ticks.watch(base, cb),
    () => ticks.get(base),
  );

/** Increases at most once per `ms` while prices are changing. For sorting and totals over many assets. */
export function useTickBeat(ms: number): number {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    let seen = ticks.version;
    const t = setInterval(() => {
      if (ticks.version === seen || document.hidden) return;
      seen = ticks.version;
      setBeat((b) => b + 1);
    }, ms);
    return () => clearInterval(t);
  }, [ms]);
  return beat;
}
