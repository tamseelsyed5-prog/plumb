import {
  type AssetClass,
  type AssetProfile,
  type AssetTick,
  aggregateDerivatives,
  closesByDay,
  computeChanges,
  computeTechnicals,
  type DailyCloses,
  type DerivativesQuote,
  type GlobalStats,
  HOUR,
  type Instrument,
  isRiskAsset,
  type Liquidation,
  type MarketKind,
  MINUTE,
  marketTotals,
  mergeBooks,
  type NewsItem,
  OrderBook,
  PERP_VENUES,
  type PerpVenueId,
  type Technicals,
  VENUE_NAMES,
  VENUES,
  type VenueId,
} from '@plumb/core';
import { CATALOG, catalogEntry, coinGeckoId } from './catalog.ts';
import { FeedError, fetchJson, setRelay, TtlCache } from './http.ts';
import { LiquidationLog } from './liquidation-log.ts';
import type {
  ApiMethod,
  DataApi,
  DataSource,
  Emit,
  Sourced,
  Topic,
  TopicPayload,
  VenueSeries,
  VenueStatus,
} from './source.ts';
import { coinGeckoCoins, coinGeckoGlobal, coinGeckoMarkets } from './sources/coingecko.ts';
import { deribitOptions } from './sources/deribit.ts';
import { fearGreedIndex } from './sources/feargreed.ts';
import { VenueStream } from './stream.ts';
import { type ChannelRequest, createAdapters, instrumentKey, type VenueAdapter } from './venues/index.ts';

export interface LiveOptions {
  /**
   * Base URL of a Plumb server's market API, e.g. `/api/market`. Snapshots that are slow or rate-limited to
   * build are read from there first, and from the exchanges directly if that fails.
   */
  remote?: string;
  /** Base URL of a Plumb server's relay, for exchanges that do not let a browser read their answers. */
  relay?: string;
  /** Keeps the record of liquidations somewhere the caller can store it. */
  log?: LiquidationLog;
  adapters?: Record<VenueId, VenueAdapter>;
  createSocket?: (url: string) => WebSocket;
  /** Headlines need a server because RSS feeds do not allow cross-origin reads. */
  news?: () => Promise<NewsItem[]>;
  /**
   * Answers many visitors, so it gathers more than one browser should, and lets nobody wait for what it can renew
   * in the background.
   */
  server?: boolean;
}

/** Venues that hold spot books and trades. */
const SPOT_VENUES: readonly VenueId[] = ['binance', 'coinbase'];
/** Bybit publishes liquidations per symbol, so only the largest contracts are followed. */
const BYBIT_LIQUIDATION_SYMBOLS = 40;
/** How often the record of liquidations is told that someone is listening. */
const LISTENING_MS = 30_000;
/** What the snapshot of RSI, volatility and changes covers. The rest is worked out when someone looks at it. */
const TECHNICAL_COINS = 100;
const TECHNICAL_OTHERS = 40;
/** Fewer than any exchange allows, so that a chart someone opens never has to queue behind this. */
const READ_AT_ONCE = 4;
const RETRY_VENUE_MS = 30_000;
/** More daily candles than any market has. Six requests today, and the answer is kept for an hour. */
const MOST_DAYS = 6_000;
type Places = readonly (readonly [VenueId, MarketKind])[];
/** Where to look for the longest history of an asset. */
const LONGEST: Places = [
  ['binance', 'spot'],
  ['binance', 'perp'],
  ['coinbase', 'spot'],
  ['bybit', 'perp'],
  ['okx', 'perp'],
  ['hyperliquid', 'perp'],
];
/** Where to look for candles without gaps. Binance serves those of its spot markets in every country. */
const BUSIEST: Places = [
  ['binance', 'spot'],
  ['binance', 'perp'],
  ['bybit', 'perp'],
  ['okx', 'perp'],
  ['hyperliquid', 'perp'],
  ['coinbase', 'spot'],
];
/** Some networks reach an exchange's spot markets but not its futures. */
const FUTURES_SILENT_MS = 15_000;
/** Where prices come from when Binance has none, in this order. */
const OTHER_PRICES: readonly VenueId[] = ['okx', 'bybit', 'hyperliquid', 'coinbase'];
const SILENT_MS = 8_000;
const POLL_PRICES_MS = 4_000;
/** Every so many rounds, all of them are asked for the few assets that Binance does not list. */
const FULL_ROUND = 8;
/** An exchange that takes longer than this joins the list of assets with its next answer. */
const PATIENCE_MS = 4_000;
const SMALLER_FOR_MS = 15 * MINUTE;

interface SharedBook {
  book: OrderBook;
  request: ChannelRequest;
  venue: VenueId;
  listeners: Set<() => void>;
  restartedAt: number;
}

/** Real market data: exchange WebSockets and REST, CoinGecko, Deribit and alternative.me. */
export class LiveSource implements DataSource {
  readonly mode = 'live' as const;
  private readonly adapters: Record<VenueId, VenueAdapter>;
  private readonly streams: Record<VenueId, VenueStream>;
  private readonly cache = new TtlCache();
  private readonly byKey = new Map<string, Instrument>();
  private readonly loading = new Map<VenueId, { at: number; ready: Promise<Instrument[]> }>();
  private readonly errors = new Map<VenueId, string>();
  private readonly books = new Map<string, SharedBook>();
  private readonly log: LiquidationLog;
  private readonly listeners = {
    tickers: new Set<Emit<'tickers'>>(),
    liquidations: new Set<Emit<'liquidations'>>(),
    trades: new Map<string, Set<Emit<'trades'>>>(),
    bar: new Map<string, Set<Emit<'bar'>>>(),
  };
  /** Binance has two separate services. Set when only one of them answered. */
  private binanceOnly: MarketKind | undefined;
  private lastTick = 0;
  private lastPerpTick = 0;
  /** The last price seen of everything that trades. */
  private readonly latest = new Map<string, AssetTick>();
  /** What CoinGecko knows about coins beyond the largest. */
  private smaller = new Map<string, AssetProfile>();
  /** Until when the server is not asked, because there is none, or because it is too slow with an answer. */
  private remoteDownUntil = 0;
  private readonly slowUntil = new Map<ApiMethod, number>();
  private closed = false;
  readonly api: DataApi;

  private readonly o: LiveOptions;

  constructor(o: LiveOptions = {}) {
    this.o = o;
    this.log = o.log ?? new LiquidationLog();
    if (o.relay) setRelay(o.relay);
    this.adapters = o.adapters ?? createAdapters();
    this.streams = Object.fromEntries(
      VENUES.map((v) => [
        v,
        new VenueStream(this.adapters[v].codec, this.sink, () => this.onVenueState(v), o.createSocket),
      ]),
    ) as Record<VenueId, VenueStream>;
    this.api = this.buildApi();
  }

  // ── Instruments ──────────────────────────────────────────────────────

  private venue(id: VenueId): Promise<Instrument[]> {
    const cur = this.loading.get(id);
    if (cur) return cur.ready;
    const again = () => setTimeout(() => this.loading.delete(id), RETRY_VENUE_MS);
    const ready = this.adapters[id].instruments().then((list) => {
      for (const i of list) this.byKey.set(i.key, i);
      this.errors.delete(id);
      if (id === 'binance') {
        this.binanceOnly = (['spot', 'perp'] as const).find((k) => list.every((i) => i.kind === k));
        if (this.binanceOnly) again();
      }
      return list;
    });
    this.loading.set(id, { at: Date.now(), ready });
    ready.catch((e: unknown) => {
      this.errors.set(id, e instanceof Error ? e.message : String(e));
      again();
    });
    return ready;
  }

  private async instrument(key: string): Promise<Instrument> {
    const venue = key.split(':')[0] as VenueId;
    if (!this.adapters[venue]) throw new FeedError('http', `Unknown exchange in "${key}"`);
    await this.venue(venue);
    const inst = this.byKey.get(key);
    if (!inst) throw new FeedError('http', `${VENUE_NAMES[venue]} does not list ${key.split(':')[2]}`);
    return inst;
  }

  /** Resolves when at least one venue answered; rejects when none did. Used to choose between live and simulated data. */
  async probe(): Promise<void> {
    await Promise.any(VENUES.map((v) => this.venue(v))).catch(() => {
      throw new FeedError('network', 'No exchange could be reached');
    });
  }

  // ── Streams ──────────────────────────────────────────────────────────

  private readonly sink = {
    tickers: (ticks: AssetTick[]) => {
      const now = Date.now();
      this.lastTick = now;
      if (ticks.some((t) => t.kind === 'perp')) this.lastPerpTick = now;
      // One market per asset, or its price would flip between two sources. The perpetual comes first because charts,
      // alerts and paper trades use it too. Spot steps in where there is none, or where futures are out of reach.
      const futures = now - this.lastPerpTick < FUTURES_SILENT_MS;
      const out = ticks.filter(
        (t) => t.kind === 'perp' || !futures || !this.byKey.has(instrumentKey('binance', 'perp', t.base)),
      );
      for (const t of out) this.latest.set(t.base, t);
      if (out.length) for (const l of this.listeners.tickers) l(out);
    },
    trades: (inst: Instrument, trades: TopicPayload['trades']) => {
      for (const l of this.listeners.trades.get(`${inst.kind}:${inst.base}:${inst.venue}`) ?? []) l(trades);
    },
    bookSnapshot: (
      inst: Instrument,
      b: Parameters<OrderBook['snapshot']>[0],
      a: Parameters<OrderBook['snapshot']>[1],
      t: number,
    ) => {
      const s = this.books.get(inst.key);
      if (!s) return;
      s.book.snapshot(b, a, t);
      for (const l of s.listeners) l();
    },
    bookDelta: (
      inst: Instrument,
      b: Parameters<OrderBook['apply']>[0],
      a: Parameters<OrderBook['apply']>[1],
      t: number,
    ) => {
      const s = this.books.get(inst.key);
      if (!s) return;
      s.book.apply(b, a, t);
      // A crossed book means an update was lost. Ask for a new snapshot, but not in a tight loop.
      if (s.book.crossed && Date.now() - s.restartedAt > 5_000) {
        s.restartedAt = Date.now();
        this.streams[s.venue].restart(s.request);
        return;
      }
      for (const l of s.listeners) l();
    },
    bar: (inst: Instrument, tf: string, bar: TopicPayload['bar'][number]) => {
      for (const l of this.listeners.bar.get(`${inst.key}:${tf}`) ?? []) l([bar]);
    },
    liquidations: (items: Liquidation[]) => {
      const fresh = this.log.add(items);
      if (fresh.length) for (const l of this.listeners.liquidations) l(fresh);
    },
  };

  private onVenueState(venue: VenueId): void {
    if (this.closed || this.streams[venue].stats()?.state === 'open') return;
    // Levels from a dropped connection are no longer true; hide them until the next snapshot.
    for (const s of this.books.values()) {
      if (s.venue !== venue) continue;
      s.book.snapshot([], [], Date.now());
      for (const l of s.listeners) l();
    }
  }

  subscribe<T extends Topic>(topic: T, emit: Emit<T['type']>): () => void {
    switch (topic.type) {
      case 'tickers':
        return this.subscribeTickers(emit as Emit<'tickers'>);
      case 'derivatives':
        return this.poll(30_000, async () =>
          (emit as Emit<'derivatives'>)((await this.api.derivatives()).data),
        );
      case 'liquidations':
        return this.subscribeLiquidations(emit as Emit<'liquidations'>);
      case 'trades':
        return this.subscribeTrades(topic, emit as Emit<'trades'>);
      case 'book':
        return this.subscribeBook(topic, emit as Emit<'book'>);
      case 'bar':
        return this.subscribeBar(topic, emit as Emit<'bar'>);
    }
  }

  /** Runs now and then on an interval, never overlapping. */
  private poll(ms: number, job: () => Promise<void>): () => void {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const run = async () => {
      await job().catch(() => {});
      if (!stopped) timer = setTimeout(run, ms);
    };
    void run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }

  /** Whether Binance is streaming this asset's price at the moment. */
  private streamed(base: string): boolean {
    const now = Date.now();
    if (now - this.lastTick >= SILENT_MS) return false;
    const lists = (kind: MarketKind) => this.byKey.has(instrumentKey('binance', kind, base));
    return lists('spot') || (now - this.lastPerpTick < FUTURES_SILENT_MS && lists('perp'));
  }

  private tickers(venue: VenueId, kind: MarketKind): Promise<AssetTick[]> {
    return this.cache.get(`tickers:${venue}:${kind}`, POLL_PRICES_MS - 1_000, () =>
      this.adapters[venue].tickers!(kind),
    );
  }

  /** Prices that Binance does not stream, each from the first of these venues that has one. */
  private async otherPrices(venues: readonly VenueId[], withSpot: boolean): Promise<AssetTick[]> {
    const sets = await Promise.all(
      venues.map(async (v) => {
        const kinds: MarketKind[] = v === 'coinbase' ? ['spot'] : withSpot ? ['perp', 'spot'] : ['perp'];
        // An asset is known by its place in the exchange's list, so that comes first.
        const all = await this.venue(v).then(
          () => Promise.all(kinds.map((k) => this.tickers(v, k).catch(() => []))),
          () => [],
        );
        return all.flat();
      }),
    );
    const out = new Map<string, AssetTick>();
    for (const t of sets.flat()) if (!out.has(t.base) && !this.streamed(t.base)) out.set(t.base, t);
    return [...out.values()];
  }

  private subscribeTickers(emit: Emit<'tickers'>): () => void {
    this.listeners.tickers.add(emit);
    let stopped = false;
    let started = false;
    const reqs: ChannelRequest[] = [
      { type: 'tickers', kind: 'spot' },
      { type: 'tickers', kind: 'perp' },
    ];
    void this.venue('binance').then(
      async () => {
        if (stopped) return;
        for (const r of reqs) this.streams.binance.add(r);
        // The stream only carries markets that just traded, so start from a full snapshot.
        for (const kind of ['perp', 'spot'] as const) {
          const all = await this.tickers('binance', kind).catch(() => []);
          if (!stopped) this.sink.tickers(all);
        }
        started = true;
      },
      () => {},
    );
    // Binance may be out of reach, or only its futures, or it accepted the socket and went silent. And it does not
    // list everything. Others fill in, but not before it had its chance, or prices would jump between two sources.
    const since = Date.now();
    let round = 0;
    const stopPolling = this.poll(POLL_PRICES_MS, async () => {
      const quiet = (last: number) => Date.now() - Math.max(last, since) >= SILENT_MS;
      if (!started && !quiet(0)) return;
      const silent = quiet(this.lastTick);
      const give = (ticks: AssetTick[]) => {
        for (const t of ticks) this.latest.set(t.base, t);
        if (ticks.length && !stopped) emit(ticks);
        return ticks.length > 0;
      };
      if (round++ % FULL_ROUND === 0) give(await this.otherPrices(OTHER_PRICES, silent));
      else if (quiet(this.lastPerpTick))
        for (const v of OTHER_PRICES) if (give(await this.otherPrices([v], silent))) return;
    });
    return () => {
      stopped = true;
      this.listeners.tickers.delete(emit);
      stopPolling();
      if (!this.listeners.tickers.size) for (const r of reqs) this.streams.binance.remove(r);
    };
  }

  private subscribeLiquidations(emit: Emit<'liquidations'>): () => void {
    this.listeners.liquidations.add(emit);
    const added: [VenueId, ChannelRequest][] = [];
    let stopped = false;
    const add = (v: VenueId, r: ChannelRequest) => {
      if (stopped) return;
      if (this.streams[v].add(r)) added.push([v, r]);
    };
    for (const v of ['binance', 'okx'] as const)
      void this.venue(v).then(
        () => add(v, { type: 'liquidations' }),
        () => {},
      );
    void Promise.all([this.venue('bybit'), this.api.derivatives()]).then(
      ([, d]) => {
        const top = aggregateDerivatives(d.data).slice(0, BYBIT_LIQUIDATION_SYMBOLS);
        for (const { base } of top) {
          const inst = this.byKey.get(instrumentKey('bybit', 'perp', base));
          if (inst) add('bybit', { type: 'liquidations', inst });
        }
      },
      () => {},
    );
    const stopNoting = this.poll(LISTENING_MS, async () => {
      if (added.some(([v, r]) => this.streams[v].carries(r))) this.log.listen();
    });
    return () => {
      stopped = true;
      stopNoting();
      this.listeners.liquidations.delete(emit);
      if (!this.listeners.liquidations.size) for (const [v, r] of added) this.streams[v].remove(r);
    };
  }

  private subscribeTrades(
    { base, kind }: { base: string; kind: 'spot' | 'perp' },
    emit: Emit<'trades'>,
  ): () => void {
    const cleanup: (() => void)[] = [];
    let stopped = false;
    for (const v of kind === 'spot' ? SPOT_VENUES : PERP_VENUES) {
      const channel = `${kind}:${base}:${v}`;
      const set = this.listeners.trades.get(channel) ?? new Set();
      this.listeners.trades.set(channel, set.add(emit));
      cleanup.push(() => {
        set.delete(emit);
      });
      void this.venue(v).then(
        () => {
          const inst = this.byKey.get(instrumentKey(v, kind, base));
          if (!inst || stopped) return;
          this.streams[v].add({ type: 'trades', inst });
          cleanup.push(() => {
            if (!set.size) this.streams[v].remove({ type: 'trades', inst });
          });
        },
        () => {},
      );
    }
    return () => {
      stopped = true;
      for (const f of cleanup) f();
    };
  }

  private subscribeBook(t: Extract<Topic, { type: 'book' }>, emit: Emit<'book'>): () => void {
    const held = new Map<VenueId, SharedBook>();
    let stopped = false;
    const read = () => {
      const books = [...held.values()].filter((s) => s.book.time > 0).map((s) => s.book.read(2_000));
      return books.length ? { ...mergeBooks(books, t.step, t.depth), venue: t.venue } : null;
    };
    const changed = () => emit(read);
    const venues = t.venue === 'all' ? (t.kind === 'spot' ? SPOT_VENUES : PERP_VENUES) : [t.venue];
    for (const v of venues) {
      void this.venue(v).then(
        () => {
          const inst = this.byKey.get(instrumentKey(v, t.kind, t.base));
          if (!inst || stopped) return;
          let s = this.books.get(inst.key);
          if (!s) {
            s = {
              book: new OrderBook(v),
              request: { type: 'book', inst },
              venue: v,
              listeners: new Set(),
              restartedAt: 0,
            };
            this.books.set(inst.key, s);
            this.streams[v].add(s.request);
          }
          s.listeners.add(changed);
          held.set(v, s);
          changed();
        },
        () => {},
      );
    }
    return () => {
      stopped = true;
      for (const [v, s] of held) {
        s.listeners.delete(changed);
        if (s.listeners.size) continue;
        this.streams[v].remove(s.request);
        for (const [k, x] of this.books) if (x === s) this.books.delete(k);
      }
    };
  }

  private subscribeBar(t: Extract<Topic, { type: 'bar' }>, emit: Emit<'bar'>): () => void {
    const channel = `${t.key}:${t.tf}`;
    const set = this.listeners.bar.get(channel) ?? new Set();
    this.listeners.bar.set(channel, set.add(emit));
    let stopped = false;
    let stopPolling: (() => void) | null = null;
    let req: ChannelRequest | null = null;
    void this.instrument(t.key).then(
      (inst) => {
        if (stopped) return;
        req = { type: 'bar', inst, tf: t.tf };
        if (this.streams[inst.venue].add(req)) return;
        stopPolling = this.poll(3_000, async () =>
          emit(await this.adapters[inst.venue].bars(inst, t.tf, { limit: 2 })),
        );
      },
      () => {},
    );
    return () => {
      stopped = true;
      stopPolling?.();
      set.delete(emit);
      if (!set.size) {
        this.listeners.bar.delete(channel);
        if (req) this.streams[t.key.split(':')[0] as VenueId].remove(req);
      }
    };
  }

  // ── Requests ─────────────────────────────────────────────────────────

  /** Server first when there is one, then directly. Results are shared for `ttl`, and a server renews them early. */
  private shared<T>(
    method: ApiMethod,
    args: Record<string, string | number> | null,
    ttl: number,
    direct: () => Promise<Sourced<T>>,
  ): Promise<Sourced<T>> {
    const query = args ? `?${new URLSearchParams(Object.entries(args).map(([k, v]) => [k, String(v)]))}` : '';
    const load = async () => {
      const now = Date.now();
      if (this.o.remote && now > this.remoteDownUntil && now > (this.slowUntil.get(method) ?? 0)) {
        try {
          return (await fetchJson(`${this.o.remote}/${method}${query}`, {
            retries: 0,
            timeoutMs: 8_000,
          })) as Sourced<T>;
        } catch (e) {
          // The server is an optimization. Without it, ask the source, and do not keep knocking on a static host.
          if (!(e instanceof FeedError)) throw e;
          if (e.kind === 'timeout') this.slowUntil.set(method, Date.now() + MINUTE);
          else if (e.kind !== 'http' || e.status === 404) this.remoteDownUntil = Date.now() + 5 * MINUTE;
        }
      }
      return direct();
    };
    return this.cache.get(`${method}${query}`, ttl, load, this.o.server ? Math.min(5 * ttl, 30 * MINUTE) : 0);
  }

  private async perVenue<T>(
    base: string,
    method: 'openInterestHistory' | 'fundingHistory' | 'longShortHistory',
    call: (a: VenueAdapter, inst: Instrument) => Promise<T[]>,
  ): Promise<VenueSeries<T>[]> {
    const jobs = PERP_VENUES.filter((v) => this.adapters[v][method]).map(
      async (venue): Promise<VenueSeries<T> | null> => {
        try {
          await this.venue(venue);
          const inst = this.byKey.get(instrumentKey(venue, 'perp', base));
          return inst ? { venue, points: await call(this.adapters[venue], inst) } : null;
        } catch (e) {
          return { venue, points: [], error: e instanceof Error ? e.message : String(e) };
        }
      },
    );
    const series = (await Promise.all(jobs)).filter((s) => s !== null);
    if (series.length && series.every((s) => s.error)) throw new FeedError('network', series[0]!.error!);
    return series;
  }

  private async loadDerivatives(): Promise<Sourced<DerivativesQuote[]>> {
    const sets = await Promise.allSettled(
      PERP_VENUES.map((v) => this.venue(v).then(() => this.adapters[v].derivatives!())),
    );
    const ok: PerpVenueId[] = [];
    const data: DerivativesQuote[] = [];
    sets.forEach((s, i) => {
      if (s.status !== 'fulfilled') return;
      ok.push(PERP_VENUES[i]!);
      data.push(...s.value);
    });
    if (!ok.length) throw new FeedError('network', 'No derivatives exchange could be reached');
    return { data, via: ok.map((v) => VENUE_NAMES[v]).join(', '), asOf: Date.now() };
  }

  /** The largest coins from CoinGecko, and after them everything else that trades on an exchange. */
  private async loadUniverse(): Promise<Sourced<AssetProfile[]>> {
    let futures: DerivativesQuote[] = [];
    const exchanges = Promise.allSettled([
      this.api.derivatives().then((d) => {
        futures = d.data;
      }),
      this.refreshPrices(),
    ]);
    const [ranked] = await Promise.allSettled([coinGeckoMarkets(), atMost(PATIENCE_MS, exchanges)]);
    const first = ranked.status === 'fulfilled' ? ranked.value : this.estimates();
    if (!first.length && ranked.status === 'rejected') throw ranked.reason;
    const listed = new Set(first.map((a) => a.base));
    this.refreshSmaller(listed);
    const quotes = new Map(aggregateDerivatives(futures).map((q) => [q.base, q]));
    const rest: AssetProfile[] = [];
    for (const { base, assetClass } of this.byKey.values()) {
      if (listed.has(base)) continue;
      listed.add(base);
      const a = this.smaller.get(base) ?? emptyProfile(base, assetClass);
      const t = this.latest.get(base);
      const q = quotes.get(base);
      const price = t?.price ?? q?.markPrice ?? a.price;
      if (!(price > 0)) continue;
      const change = t?.change24h ?? q?.change24h ?? a.change24h;
      rest.push({
        ...a,
        price,
        change24h: change === null ? null : Number(change.toFixed(6)),
        volume24h: a.volume24h || q?.volume24h || t?.volume24h || 0,
      });
    }
    rest.sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0) || b.volume24h - a.volume24h);
    return {
      data: [...first, ...rest],
      via: ranked.status === 'fulfilled' ? 'CoinGecko' : 'Exchange prices with stored supply figures',
      asOf: Date.now(),
    };
  }

  /** The largest coins without CoinGecko: prices from exchanges, times the supplies in the catalog. */
  private estimates(): AssetProfile[] {
    const list = CATALOG.flatMap((c): AssetProfile[] => {
      const t = this.latest.get(c.base);
      if (c.assetClass !== 'crypto' || !t || c.circulating === null) return [];
      return [
        {
          ...emptyProfile(c.base),
          price: t.price,
          change24h: t.change24h,
          volume24h: t.volume24h,
          marketCap: t.price * c.circulating,
          fullyDilutedValue: c.max ? t.price * c.max : null,
          estimated: true,
        },
      ];
    }).sort((a, b) => b.marketCap! - a.marketCap!);
    list.forEach((a, i) => {
      a.rank = i + 1;
    });
    return list;
  }

  /** Makes sure that nearly everything has a price. While someone watches prices, the streams see to that. */
  private async refreshPrices(): Promise<void> {
    await Promise.allSettled(VENUES.map((v) => this.venue(v)));
    const traded = new Set([...this.byKey.values()].map((i) => i.base));
    if (this.listeners.tickers.size && this.latest.size > 0.9 * traded.size) return;
    for (const t of await this.otherPrices(['binance', ...OTHER_PRICES], true)) this.latest.set(t.base, t);
  }

  /** Rank, supply and longer changes of the smaller coins. Nobody waits for them: they join the next list. */
  private refreshSmaller(listed: ReadonlySet<string>): void {
    const ids = new Set<string>();
    for (const { base } of this.byKey.values()) {
      const id = listed.has(base) ? undefined : coinGeckoId(base);
      if (id) ids.add(id);
    }
    if (!ids.size) return;
    this.cache
      .get('smaller', SMALLER_FOR_MS, () => coinGeckoCoins([...ids], !!this.o.server))
      .then(
        (list) => {
          this.smaller = new Map(list.map((a) => [a.base, a]));
        },
        () => {},
      );
  }

  /**
   * CoinGecko counts coins that trade nowhere else, but its change for the whole market does not fit the changes of
   * its own coins, which are what the lists show. So that one is worked out from them.
   */
  private async loadGlobal(): Promise<Sourced<GlobalStats>> {
    const [known, list] = await Promise.allSettled([coinGeckoGlobal(), this.api.universe()]);
    const own = list.status === 'fulfilled' ? marketTotals(list.value.data, Date.now()) : null;
    if (known.status === 'fulfilled') {
      const marketCapChange24h = own?.marketCapChange24h ?? known.value.marketCapChange24h;
      return { data: { ...known.value, marketCapChange24h }, via: 'CoinGecko', asOf: Date.now() };
    }
    if (!own || list.status === 'rejected') throw known.reason;
    return { data: own, via: list.value.via, asOf: Date.now() };
  }

  /** Asks the markets of one asset, one after another, until one of them has something. */
  private async firstOf<T>(
    places: Places,
    base: string,
    read: (a: VenueAdapter, inst: Instrument) => Promise<T | null>,
  ): Promise<Sourced<T>> {
    let failure: unknown;
    for (const [venue, kind] of places) {
      try {
        await this.venue(venue);
        const inst = this.byKey.get(instrumentKey(venue, kind, base));
        const data = inst ? await read(this.adapters[venue], inst) : null;
        if (data) return { data, via: `${VENUE_NAMES[venue]} candles`, asOf: Date.now() };
      } catch (e) {
        failure ??= e;
      }
    }
    throw failure ?? new FeedError('http', `No exchange has candles for ${base}`);
  }

  /** `changes` adds what CoinGecko has for its coins and nobody has for stocks. */
  private readings(base: string, changes: boolean): Promise<Sourced<Technicals>> {
    return this.firstOf(BUSIEST, base, async (a, inst) => {
      const hours = await a.bars(inst, '1h', { limit: 600 });
      if (!hours.length) return null;
      const days = await a.bars(inst, '1d', { limit: changes ? 366 : 120 });
      const technicals = computeTechnicals(hours, days);
      if (!changes) return technicals;
      return { ...technicals, ...computeChanges(await a.bars(inst, '1m', { limit: 61 }), hours, days) };
    });
  }

  private async loadTechnicals(): Promise<Sourced<Record<string, Technicals>>> {
    const { data } = await this.api.universe();
    const traded = new Set([...this.byKey.values()].map((i) => i.base));
    const all = data.filter((a) => traded.has(a.base));
    const coins = all.filter((a) => isRiskAsset(a)).slice(0, TECHNICAL_COINS);
    const others = all
      .filter((a) => a.assetClass !== 'crypto')
      .sort((a, b) => b.volume24h - a.volume24h)
      .slice(0, this.o.server ? TECHNICAL_OTHERS : 0);
    const todo = [...coins, ...others];
    const out: Record<string, Technicals> = {};
    const via = new Map<string, number>();
    const work = async () => {
      for (let a = todo.shift(); a; a = todo.shift()) {
        // One that fails is shown as missing.
        const r = await this.readings(a.base, a.change7d === null).catch(() => null);
        if (!r) continue;
        out[a.base] = r.data;
        via.set(r.via, (via.get(r.via) ?? 0) + 1);
      }
    };
    await Promise.all(Array.from({ length: READ_AT_ONCE }, work));
    if (!via.size) throw new FeedError('network', 'Candles for technical readings could not be loaded');
    const [most] = [...via].sort((a, b) => b[1] - a[1])[0]!;
    return { data: out, via: via.size > 1 ? `Mostly ${most}` : most, asOf: Date.now() };
  }

  private loadDailyCloses(base: string): Promise<Sourced<DailyCloses>> {
    return this.firstOf(LONGEST, base, async (a, inst) => {
      const bars = await a.bars(inst, '1d', { limit: MOST_DAYS });
      return bars.length ? closesByDay(bars) : null;
    });
  }

  private buildApi(): DataApi {
    const direct = async <T>(via: string, load: () => Promise<T>): Promise<Sourced<T>> => ({
      data: await load(),
      via,
      asOf: Date.now(),
    });
    return {
      instruments: ({ venue }) => this.venue(venue),
      universe: () => this.shared('universe', null, 60_000, () => this.loadUniverse()),
      global: () => this.shared('global', null, 120_000, () => this.loadGlobal()),
      derivatives: () => this.shared('derivatives', null, 25_000, () => this.loadDerivatives()),
      technicals: () => this.shared('technicals', null, 300_000, () => this.loadTechnicals()),
      assetTechnicals: ({ base }) =>
        this.shared('assetTechnicals', { base }, 300_000, () => this.readings(base, true)),
      bars: async ({ key, tf, range }) => {
        const inst = await this.instrument(key);
        return this.adapters[inst.venue].bars(inst, tf, range);
      },
      dailyCloses: ({ base }) => this.shared('dailyCloses', { base }, HOUR, () => this.loadDailyCloses(base)),
      openInterestHistory: ({ base, interval, limit }) =>
        this.cache.get(`oi:${base}:${interval}:${limit}`, 60_000, () =>
          this.perVenue(base, 'openInterestHistory', (a, i) => a.openInterestHistory!(i, interval, limit)),
        ),
      fundingHistory: ({ base, days }) =>
        this.cache.get(`funding:${base}:${days}`, 300_000, () =>
          this.perVenue(base, 'fundingHistory', (a, i) => a.fundingHistory!(i, days)),
        ),
      longShortHistory: ({ base, interval, limit }) =>
        this.cache.get(`ls:${base}:${interval}:${limit}`, 60_000, () =>
          this.perVenue(base, 'longShortHistory', (a, i) => a.longShortHistory!(i, interval, limit)),
        ),
      liquidationHistory: (q) =>
        this.shared(
          'liquidationHistory',
          { base: q.base ?? '', interval: q.interval, limit: q.limit },
          15_000,
          async () => ({
            data: this.log.history(q.base, q.interval, q.limit),
            via: 'Recorded in this session',
            asOf: Date.now(),
            since: this.log.since ?? Date.now(),
          }),
        ),
      recentLiquidations: () =>
        this.shared('recentLiquidations', null, 5_000, async () => ({
          data: this.log.recent(200),
          via: 'Recorded in this session',
          asOf: Date.now(),
        })),
      options: ({ base }) =>
        this.shared('options', { base }, 120_000, () => direct('Deribit', () => deribitOptions(base))),
      fearGreed: ({ days }) =>
        this.shared('fearGreed', { days }, 1_800_000, () =>
          direct('alternative.me', () => fearGreedIndex(days)),
        ),
      news: () =>
        this.shared('news', null, 120_000, async () => {
          if (!this.o.news)
            throw new FeedError('http', 'Headlines come through the Plumb server, which is not running');
          return direct('RSS', this.o.news);
        }),
    };
  }

  // ── Status ───────────────────────────────────────────────────────────

  private statsAt = Date.now();
  status(): VenueStatus[] {
    const seconds = Math.max(0.001, (Date.now() - this.statsAt) / 1000);
    this.statsAt = Date.now();
    return VENUES.map((venue) => {
      const s = this.streams[venue].stats();
      const error = this.errors.get(venue);
      return {
        venue,
        state: s
          ? s.state === 'open'
            ? 'live'
            : s.state === 'connecting'
              ? 'connecting'
              : 'offline'
          : error
            ? 'offline'
            : 'idle',
        messagesPerSecond: s ? s.messages / seconds : 0,
        error,
        only: venue === 'binance' ? this.binanceOnly : undefined,
      };
    });
  }

  nudge(): void {
    for (const v of VENUES) {
      this.streams[v].nudge();
      if (this.errors.has(v)) this.loading.delete(v);
    }
  }

  close(): void {
    this.closed = true;
    for (const v of VENUES) this.streams[v].close();
    this.cache.clear();
  }
}

/** Settles with the promise, or without a result when it takes longer than `ms`. */
function atMost<T>(ms: number, promise: Promise<T>): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function emptyProfile(base: string, assetClass?: AssetClass): AssetProfile {
  const c = catalogEntry(base);
  return {
    base,
    name: c?.name ?? base,
    assetClass: c?.assetClass ?? assetClass ?? 'crypto',
    rank: null,
    sectors: c?.sectors ?? [],
    price: Number.NaN,
    marketCap: null,
    fullyDilutedValue: null,
    volume24h: 0,
    circulatingSupply: c?.circulating ?? null,
    totalSupply: null,
    maxSupply: c?.max ?? null,
    change1h: null,
    change24h: null,
    change7d: null,
    change30d: null,
    change90d: null,
    change1y: null,
    allTimeHigh: null,
    allTimeHighTime: null,
    sparkline: [],
  };
}
