import {
  type AssetDerivatives,
  aggregateDerivatives,
  type Bar,
  buildRow,
  type DataMode,
  type DerivativesQuote,
  HOUR,
  type Instrument,
  type Liquidation,
  type MarketKind,
  type MarketRow,
  PERP_VENUES,
  type Technicals,
  type Timeframe,
  type Trade,
  VENUES,
  type VenueId,
} from '@plumb/core';
import type { DataApi, HistoryInterval, Sourced } from '@plumb/feeds';
import {
  keepPreviousData,
  QueryClient,
  type UseQueryResult,
  useQueries,
  useQuery,
} from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { api, feed, useMode } from './feed.ts';
import { ticks, useTickBeat } from './ticks.ts';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 10 * 60_000,
      // The data layer already retries and falls back; asking again at once would only repeat that.
      retry: 1,
      retryDelay: 3_000,
      refetchOnWindowFocus: true,
      placeholderData: keepPreviousData,
    },
  },
});

/** Everything on screen belongs to one source, so a switch between live and simulated data starts clean. */
export function startQueries(): void {
  feed.onMode((s) => {
    if (s.mode === null) queryClient.removeQueries({ queryKey: ['market'] });
  });
}

type Result<M extends keyof DataApi> = Awaited<ReturnType<DataApi[M]>>;

function useMarket<M extends keyof DataApi>(
  method: M,
  arg?: Parameters<DataApi[M]>[0],
  opts: {
    every?: number | ((data: Result<M> | undefined) => number);
    enabled?: boolean;
    keep?: boolean;
  } = {},
) {
  const { mode } = useMode();
  const { every } = opts;
  return useQuery<Result<M>>({
    queryKey: ['market', mode, method, arg ?? null],
    queryFn: () => (api[method] as (a: unknown) => Promise<Result<M>>)(arg),
    refetchInterval: typeof every === 'function' ? (q) => every(q.state.data) : every,
    enabled: mode !== null && (opts.enabled ?? true),
    ...(opts.keep === false ? { placeholderData: undefined } : {}),
  });
}

export const useUniverse = () => useMarket('universe', undefined, { every: 60_000 });
export const useGlobal = () => useMarket('global', undefined, { every: 60_000 });
export const useTechnicals = () => useMarket('technicals', undefined, { every: 300_000 });
/** One answer holds the readings of what is traded most. For anything else they are asked for on their own. */
export function useAssetTechnicals(base: string): Technicals | undefined {
  const all = useTechnicals();
  const known = all.data?.data[base];
  const own = useMarket(
    'assetTechnicals',
    { base },
    { every: 300_000, enabled: all.isFetched && !known, keep: false },
  );
  return known ?? own.data?.data;
}
export const useFearGreed = (days = 365) => useMarket('fearGreed', { days });
export const useNews = () => useMarket('news', undefined, { every: 120_000 });
export const useOptions = (base: string) => useMarket('options', { base }, { every: 120_000 });
export const useOpenInterestHistory = (base: string, interval: HistoryInterval, limit: number) =>
  useMarket('openInterestHistory', { base, interval, limit }, { every: 60_000 });
export const useFundingHistory = (base: string, days: number) =>
  useMarket('fundingHistory', { base, days }, { every: 300_000 });
export const useLongShortHistory = (base: string, interval: HistoryInterval, limit: number) =>
  useMarket('longShortHistory', { base, interval, limit }, { every: 60_000 });
export const useLiquidationHistory = (base: string | null, interval: HistoryInterval, limit: number) =>
  useMarket('liquidationHistory', { base, interval, limit }, { every: 15_000 });
export const useBars = (key: string | null, tf: Timeframe, limit: number) =>
  useMarket('bars', { key: key ?? '', tf, range: { limit } }, { every: 60_000, enabled: key !== null });

export const useDailyCloses = (base: string) => useMarket('dailyCloses', { base }, { every: HOUR });

/** What an asset cost at a past moment, from the hour that contains it. Null when there is no record of it. */
export function usePriceAt(base: string, time: number | null, enabled: boolean) {
  const { mode } = useMode();
  const key = useMainMarket(base)?.key;
  const hour = time === null ? 0 : Math.floor(time / HOUR) * HOUR;
  return useQuery({
    queryKey: ['market', mode, 'price-at', key, hour],
    enabled: mode !== null && !!key && hour > 0 && enabled,
    staleTime: Number.POSITIVE_INFINITY,
    placeholderData: undefined,
    queryFn: async () => {
      const bars = await api.bars({
        key: key!,
        tf: '1h',
        range: { from: hour - 3 * HOUR, to: hour, limit: 4 },
      });
      return bars.findLast((b) => b.time <= hour)?.close ?? null;
    },
  });
}

/** Bars of several markets at once, by key. Markets that fail are missing from the result. */
export function useManyBars(keys: readonly string[], tf: Timeframe, limit: number) {
  const { mode } = useMode();
  const joined = keys.join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `joined` stands for the list.
  const combine = useCallback(
    (results: UseQueryResult<Bar[]>[]) => ({
      pending: results.some((r) => r.isPending),
      failed: results.filter((r) => r.isError && !r.data).length,
      data: new Map(results.flatMap((r, i) => (r.data && keys[i] ? [[keys[i], r.data] as const] : []))),
    }),
    [joined],
  );
  return useQueries({
    queries: keys.map((key) => {
      const arg = { key, tf, range: { limit } };
      return {
        queryKey: ['market', mode, 'bars', arg],
        queryFn: () => api.bars(arg),
        enabled: mode !== null,
        staleTime: 300_000,
      };
    }),
    combine,
  });
}

// ── Derivatives ────────────────────────────────────────────────────────

/** A value fed by a stream while anything is watching it. */
class Streamed<T> {
  private value: T;
  private readonly listeners = new Set<() => void>();
  private stop: (() => void) | null = null;
  private readonly empty: T;
  private readonly start: (set: (update: (v: T) => T) => void) => () => void;

  constructor(empty: T, start: (set: (update: (v: T) => T) => void) => () => void) {
    this.empty = empty;
    this.value = empty;
    this.start = start;
    feed.onMode((s) => {
      if (s.mode === null) this.update(() => this.empty);
    });
  }

  private update(f: (v: T) => T): void {
    const next = f(this.value);
    if (next === this.value) return;
    this.value = next;
    for (const l of this.listeners) l();
  }

  readonly get = (): T => this.value;

  readonly subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    this.stop ??= this.start((f) => this.update(f));
    return () => {
      this.listeners.delete(cb);
      if (this.listeners.size) return;
      this.stop?.();
      this.stop = null;
    };
  };
}

interface DerivativesState {
  quotes: DerivativesQuote[];
  byBase: Map<string, AssetDerivatives>;
  /** Largest open interest first. */
  rows: AssetDerivatives[];
  time: number;
}

export const derivatives = new Streamed<DerivativesState>(
  { quotes: [], byBase: new Map(), rows: [], time: 0 },
  (set) =>
    feed.subscribe({ type: 'derivatives' }, (quotes) => {
      const rows = aggregateDerivatives(quotes);
      set(() => ({ quotes, rows, byBase: new Map(rows.map((r) => [r.base, r])), time: Date.now() }));
    }),
);
export const useDerivatives = () => useSyncExternalStore(derivatives.subscribe, derivatives.get);

const MAX_LIQUIDATIONS = 400;
/** By the time they happened, because exchanges report some of them late. */
const newestFirst = (all: Liquidation[]): Liquidation[] =>
  all.sort((a, b) => b.time - a.time).slice(0, MAX_LIQUIDATIONS);

/** Newest first. Begins with those the server has seen. */
export const liquidations = new Streamed<Liquidation[]>([], (set) => {
  const catchUp = () =>
    void api.recentLiquidations().then(
      ({ data }) =>
        set((live) => {
          const seen = new Set(live.map((l) => l.id));
          return newestFirst([...live, ...data.filter((l) => !seen.has(l.id)).reverse()]);
        }),
      () => {},
    );
  if (feed.mode.mode) catchUp();
  const stops = [
    feed.onMode((s) => s.mode && catchUp()),
    feed.subscribe({ type: 'liquidations' }, (items) =>
      set((v) => newestFirst([...items.toReversed(), ...v])),
    ),
  ];
  return () => {
    for (const stop of stops) stop();
  };
});
export const useLiquidations = () => useSyncExternalStore(liquidations.subscribe, liquidations.get);

const MAX_TRADES = 150;
const tradeStreams = new Map<string, Streamed<Trade[]>>();
export function tradesOf(base: string, kind: MarketKind): Streamed<Trade[]> {
  const key = `${kind}:${base}`;
  let s = tradeStreams.get(key);
  if (!s) {
    s = new Streamed<Trade[]>([], (set) =>
      feed.subscribe({ type: 'trades', base, kind }, (items) =>
        set((v) => [...items.toReversed(), ...v].slice(0, MAX_TRADES)),
      ),
    );
    tradeStreams.set(key, s);
  }
  return s;
}
export function useTrades(base: string, kind: MarketKind): Trade[] {
  const s = tradesOf(base, kind);
  return useSyncExternalStore(s.subscribe, s.get);
}

// ── The merged table ───────────────────────────────────────────────────

/** Ranking, derivatives and technicals as one row per asset, with prices no older than `beatMs`. */
export function useRows(beatMs = 3_000) {
  const universe = useUniverse();
  const technicals = useTechnicals();
  const { byBase } = useDerivatives();
  const beat = useTickBeat(beatMs);
  const base = useMemo(
    () => universe.data?.data.map((a) => buildRow(a, byBase.get(a.base), technicals.data?.data[a.base])),
    [universe.data, technicals.data, byBase],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `beat` says that prices in the store have changed.
  const rows = useMemo(() => base?.map(withTick), [base, beat]);
  return { rows, universe, technicals };
}

/** Applies the latest price. Everything derived from it moves by the same ratio. */
export function withTick(r: MarketRow): MarketRow {
  const t = ticks.get(r.base);
  if (!t || !(r.price > 0)) return r;
  const k = t.price / r.price;
  const shift = (c: number | null) => (c === null ? null : (1 + c) * k - 1);
  return {
    ...r,
    price: t.price,
    change1h: shift(r.change1h),
    change24h: t.change24h,
    change7d: shift(r.change7d),
    change30d: shift(r.change30d),
    change90d: shift(r.change90d),
    change1y: shift(r.change1y),
    marketCap: r.marketCap === null ? null : r.marketCap * k,
    fullyDilutedValue: r.fullyDilutedValue === null ? null : r.fullyDilutedValue * k,
    fromHigh: r.fromHigh === null ? null : Math.min(0, (1 + r.fromHigh) * k - 1),
  };
}

// ── Instruments ────────────────────────────────────────────────────────

export interface MarketIndex {
  all: Instrument[];
  byKey: Map<string, Instrument>;
  /** Best first. */
  byBase: Map<string, Instrument[]>;
  /** Exchanges that have yet to say what they list. */
  pending: readonly VenueId[];
  /** Whether they are still worth waiting for. */
  patient: boolean;
}

/** What one exchange lists. */
export const listOf = (venue: VenueId, mode: DataMode | null) => ({
  queryKey: ['market', mode, 'instruments', { venue }],
  queryFn: () => api.instruments({ venue }),
  // New listings are rare.
  staleTime: 600_000,
});

/** An exchange that is not there this long after the first one joins later. */
const PATIENCE_MS = 2_000;

/** The markets of every exchange that has answered so far. */
export function useMarkets(): { index: MarketIndex | undefined; error: unknown; retry(): void } {
  const { mode } = useMode();
  const lists = useQueries({
    queries: VENUES.map((venue) => ({
      ...listOf(venue, mode),
      enabled: mode !== null,
      // One that did not answer should not be missing for long.
      refetchInterval: (q: { state: { data?: Instrument[] } }) => (q.state.data ? 600_000 : 120_000),
      retry: false,
      retryOnMount: false,
      placeholderData: undefined,
    })),
  });
  const waited = useQuery({
    queryKey: ['market', mode, 'patience'],
    queryFn: () => new Promise<boolean>((done) => setTimeout(done, PATIENCE_MS, true)),
    enabled: lists.some((l) => l.data),
    staleTime: Number.POSITIVE_INFINITY,
    placeholderData: undefined,
  }).data;
  // One that has failed stays so while it is asked again, or everything that waits for it would start over.
  const answers = lists.map((l) => l.data ?? (l.isFetched ? 'failed' : 'pending'));
  return {
    index: indexOf(answers, !waited && answers.includes('pending')),
    error: lists.every((l) => l.isError) ? lists[0]!.error : null,
    retry: () => {
      // Or it would only hear again what went wrong before.
      feed.nudge();
      void queryClient.refetchQueries({ queryKey: ['market', mode, 'instruments'] });
    },
  };
}
export const useMarketIndex = (): MarketIndex | undefined => useMarkets().index;

let latest: { from: readonly unknown[]; index: MarketIndex | undefined } = { from: [], index: undefined };
/** Many components ask at the same time. They share one index. */
function indexOf(
  answers: readonly (Instrument[] | 'pending' | 'failed')[],
  patient: boolean,
): MarketIndex | undefined {
  const from = [...answers, patient];
  if (from.length !== latest.from.length || from.some((x, i) => x !== latest.from[i])) {
    const all = answers.flatMap((a) => (typeof a === 'string' ? [] : a));
    const pending = VENUES.filter((_, i) => answers[i] === 'pending');
    latest = { from, index: all.length ? indexInstruments(all, pending, patient) : undefined };
  }
  return latest.index;
}

/** Perpetuals before spot markets, and Binance first: the deepest market for nearly everything. */
const rank = (kind: MarketKind, venue: VenueId): number =>
  (kind === 'perp' ? 0 : VENUES.length) + VENUES.indexOf(venue);

/**
 * The market that stands for an asset, the same one everywhere. Null when there is none. Undefined while an
 * exchange that would come before it has yet to answer, so nothing jumps from one exchange to the next as they do.
 */
export function mainMarket(index: MarketIndex | undefined, base: string): Instrument | null | undefined {
  if (!index) return undefined;
  const best = index.byBase.get(base)?.[0];
  if (!best) return index.pending.length ? undefined : null;
  const first = (v: VenueId) => rank((PERP_VENUES as readonly VenueId[]).includes(v) ? 'perp' : 'spot', v);
  return index.patient && index.pending.some((v) => first(v) < rank(best.kind, best.venue))
    ? undefined
    : best;
}
export const useMainMarket = (base: string): Instrument | null | undefined =>
  mainMarket(useMarketIndex(), base);

export function indexInstruments(
  all: Instrument[],
  pending: readonly VenueId[] = [],
  patient = false,
): MarketIndex {
  const byBase = new Map<string, Instrument[]>();
  for (const i of all) {
    const list = byBase.get(i.base);
    if (list) list.push(i);
    else byBase.set(i.base, [i]);
  }
  for (const list of byBase.values()) list.sort((a, b) => rank(a.kind, a.venue) - rank(b.kind, b.venue));
  return { all, byKey: new Map(all.map((i) => [i.key, i])), byBase, pending, patient };
}

/** Keeps a stream alive while a component is mounted without re-rendering it. */
export function useKeepAlive<T>(s: { subscribe(cb: () => void): () => void; get(): T }): void {
  useEffect(() => s.subscribe(() => {}), [s]);
}

export type { Sourced };
