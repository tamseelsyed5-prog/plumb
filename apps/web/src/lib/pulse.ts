import {
  EventDetector,
  formatPercent,
  formatUsdPrice,
  HOUR,
  type Liquidation,
  type MarketEvent,
  type NewsItem,
} from '@plumb/core';
import { create } from 'zustand';
import { api, feed } from './feed.ts';
import { derivatives, liquidations } from './market.ts';

const MAX_EVENTS = 300;
export const useEvents = create<{
  items: MarketEvent[] /** Whether anyone has looked yet. */;
  ready: boolean;
}>()(() => ({ items: [], ready: false }));

function add(events: readonly MarketEvent[]): void {
  if (!events.length) return;
  useEvents.setState((s) => {
    const seen = new Set(s.items.map((e) => e.id));
    const fresh = events.filter((e) => !seen.has(e.id));
    return fresh.length
      ? { items: [...fresh, ...s.items].sort((a, b) => b.time - a.time).slice(0, MAX_EVENTS) }
      : s;
  });
}

/** What moved in the hour before the app opened, so the feed does not start empty. */
async function lookBack(): Promise<MarketEvent[]> {
  const { data } = await api.universe();
  const now = Date.now();
  return data
    .filter((a) => (a.rank ?? 1e9) <= 150 && Math.abs(a.change1h ?? 0) >= 0.02)
    .map((a) => {
      const c = a.change1h!;
      return {
        id: `hour-${a.base}`,
        // The reading is from now. When inside the hour it moved is not known, and the title does not claim to.
        time: now,
        kind: 'price-move',
        base: a.base,
        tone: c > 0 ? 'up' : 'down',
        title: `${a.base} ${c > 0 ? 'up' : 'down'} ${formatPercent(Math.abs(c), { sign: false })} over the past hour`,
        detail: `Now ${formatUsdPrice(a.price)}`,
        // An hour is a longer time to move in than the 15 minutes a live move gets.
        weight: Math.abs(c) / 0.04,
      } satisfies MarketEvent;
    });
}

export const newsEvent = (n: NewsItem): MarketEvent => ({
  id: `news-${n.id}`,
  time: n.time,
  kind: 'news',
  base: n.bases[0] ?? null,
  title: n.title,
  detail: n.source,
  tone: 'neutral',
  weight: 1,
  url: n.url,
});

/** The event of the past hour that stands out most. Headlines are left out: size is not known for them. */
export function standout(events: readonly MarketEvent[], now: number): MarketEvent | null {
  let best: MarketEvent | null = null;
  for (const e of events)
    if (e.kind !== 'news' && now - e.time < HOUR && (!best || e.weight > best.weight)) best = e;
  return best;
}

let running = false;
/** Starts watching once the first page has settled. Stays on, because an event missed cannot be found later. */
export function startPulse(): void {
  if (running) return;
  running = true;
  let detector = new EventDetector();
  let judged: readonly Liquidation[] = [];
  const judge = () => {
    const all = liquidations.get();
    // Which liquidation is large depends on how much of the asset is traded, so that has to be known first.
    if (all === judged || !derivatives.get().time) return;
    const known = new Set(judged.map((l) => l.id));
    judged = all;
    add(detector.onLiquidations(all.filter((l) => !known.has(l.id)).reverse()));
  };
  feed.subscribe({ type: 'tickers' }, (t) => add(detector.onTicks(t)));
  derivatives.subscribe(() => {
    add(detector.onDerivatives(derivatives.get().rows, Date.now()));
    judge();
  });
  liquidations.subscribe(judge);
  const begin = () =>
    void lookBack()
      .then(add, () => {})
      .then(() => useEvents.setState({ ready: true }));
  if (feed.mode.mode) begin();
  feed.onMode((s) => {
    if (s.mode === null) {
      detector = new EventDetector();
      judged = [];
      useEvents.setState({ items: [], ready: false });
    } else begin();
  });
}
