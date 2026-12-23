import type {
  AssetClass,
  AssetTick,
  Bar,
  DerivativesQuote,
  Instrument,
  Liquidation,
  LongShortPoint,
  Timeframe,
  TimeValue,
} from '@plumb/core';
import { DAY, fundingPer8h, normalizeBars, num, splitScaledBase, timeframeMs } from '@plumb/core';
import { assetOf } from '../catalog.ts';
import { fetchJson, RequestGate } from '../http.ts';
import { Folder } from './fold.ts';
import {
  type BarRange,
  type ChannelRequest,
  type HistoryInterval,
  instrumentKey,
  levels,
  px,
  type StreamCodec,
  type StreamSink,
  sz,
  uniqueByKey,
  type VenueAdapter,
} from './types.ts';

/** Binance's own address for public market data. It also answers where the main one is closed. */
const SPOT_DATA = 'https://data-api.binance.vision';
/** For networks that block the first. */
const SPOT = 'https://api.binance.com';
const FUTURES = 'https://fapi.binance.com';
const WS_SPOT = 'wss://data-stream.binance.vision/ws';
// USDⓈ-M streams moved behind /public (order book) and /market (everything else); the old path is gone.
const WS_PUBLIC = 'wss://fstream.binance.com/public/ws';
const WS_MARKET = 'wss://fstream.binance.com/market/ws';

/** Open interest needs one request per symbol, so only the most traded contracts are covered. */
const OI_SYMBOLS = 90;

type Json = Record<string, unknown>;
interface DepthEvent {
  U: number;
  u: number;
  pu?: number;
  b: [string, string][];
  a: [string, string][];
  E: number;
}
interface DepthSnapshot {
  lastUpdateId: number;
  bids: [string, string][];
  asks: [string, string][];
}

/**
 * Joins Binance's depth diffs to a REST snapshot following the documented rules: buffer events, load a
 * snapshot, drop events it already contains, then require every event to continue from the previous one.
 * Any gap starts over.
 */
export class DepthSync {
  private buffer: DepthEvent[] = [];
  private last: number | null = null;
  /** The next event is the first since the snapshot, so it may overlap it instead of following on exactly. */
  private fresh = false;
  private loading = false;
  private generation = 0;
  private lastLoad = 0;

  private readonly spot: boolean;
  private readonly load: () => Promise<DepthSnapshot>;
  private readonly out: {
    snapshot(b: [string, string][], a: [string, string][], time: number): void;
    delta(b: [string, string][], a: [string, string][], time: number): void;
  };
  /** Shortest time between two snapshot requests, so a flapping feed cannot burn the rate limit. */
  private readonly minReloadMs: number;

  constructor(
    spot: boolean,
    load: () => Promise<DepthSnapshot>,
    out: {
      snapshot(b: [string, string][], a: [string, string][], time: number): void;
      delta(b: [string, string][], a: [string, string][], time: number): void;
    },
    minReloadMs = 1_000,
  ) {
    this.spot = spot;
    this.load = load;
    this.out = out;
    this.minReloadMs = minReloadMs;
  }

  reset(): void {
    this.generation++;
    this.buffer = [];
    this.last = null;
    this.fresh = false;
    this.loading = false;
  }

  push(e: DepthEvent): void {
    if (this.last !== null) {
      // Spot ids are "next expected", futures ids are "last included".
      const first = this.spot ? this.last + 1 : this.last;
      if (this.fresh && e.u < first) return;
      const next = this.spot ? e.U === first : e.pu === this.last;
      // In a quiet market a snapshot can end exactly where an event ended, so the next one follows on directly.
      const continues = next || (this.fresh && e.U <= first);
      if (continues) {
        this.fresh = false;
        this.last = e.u;
        this.out.delta(e.b, e.a, e.E);
        return;
      }
      this.reset();
    }
    this.buffer.push(e);
    if (this.buffer.length > 2000) this.buffer.shift();
    void this.sync();
  }

  private async sync(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    const gen = this.generation;
    const wait = this.lastLoad + this.minReloadMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (gen !== this.generation) return;
    this.lastLoad = Date.now();
    try {
      const snap = await this.load();
      if (gen !== this.generation) return;
      const events = this.buffer;
      this.buffer = [];
      this.last = snap.lastUpdateId;
      this.fresh = true;
      this.loading = false;
      this.out.snapshot(snap.bids, snap.asks, events[events.length - 1]?.E ?? Date.now());
      for (const e of events) this.push(e);
    } catch {
      // The buffer is kept; the next event tries again once the reload delay has passed.
      if (gen === this.generation) this.loading = false;
    }
  }
}

/** `TRADIFI_PERPETUAL` covers stocks, indices and commodities, and `underlyingType` tells them apart. */
const classOf = (s: Json): AssetClass | undefined => {
  if (s.contractType !== 'TRADIFI_PERPETUAL') return undefined;
  if (s.underlyingType === 'COMMODITY') return 'commodity';
  return s.underlyingType === 'INDEX' ? 'index' : 'stock';
};

export function parseBinanceInstruments(kind: 'spot' | 'perp', info: { symbols?: Json[] }): Instrument[] {
  const out: Instrument[] = [];
  for (const s of info.symbols ?? []) {
    if (s.status !== 'TRADING') continue;
    if (kind === 'perp' && s.contractType !== 'PERPETUAL' && s.contractType !== 'TRADIFI_PERPETUAL') continue;
    const quote = String(s.quoteAsset);
    if (quote !== 'USDT' && quote !== 'USDC' && quote !== 'FDUSD') continue;
    const { base, multiplier } = splitScaledBase(String(s.baseAsset));
    const asset = assetOf(base, classOf(s), 'binance');
    const filters = (s.filters ?? []) as Json[];
    const tick = num(filters.find((f) => f.filterType === 'PRICE_FILTER')?.tickSize);
    out.push({
      key: instrumentKey('binance', kind, asset.base),
      venue: 'binance',
      kind,
      symbol: String(s.symbol),
      ...asset,
      quote,
      multiplier,
      contractSize: 1,
      tickSize: (tick > 0 ? tick : 0.01) / multiplier,
    });
  }
  return uniqueByKey(out);
}

export const parseBinanceKline = (inst: Instrument, k: unknown[]): Bar => ({
  time: Number(k[0]),
  open: px(inst, k[1]),
  high: px(inst, k[2]),
  low: px(inst, k[3]),
  close: px(inst, k[4]),
  volume: sz(inst, k[5]),
  takerBuyVolume: sz(inst, k[9]),
});

export class BinanceAdapter implements VenueAdapter {
  readonly id = 'binance' as const;
  private readonly gate = new RequestGate(8, 25);
  private spotHost: string | null = null;
  private readonly bySymbol = { spot: new Map<string, Instrument>(), perp: new Map<string, Instrument>() };
  private readonly depth = new Map<string, DepthSync>();
  private intervals: Promise<Map<string, number>> | null = null;
  private readonly oi = new Map<string, number>();
  /** Binance counts three days from the day a market opened, so they would differ from coin to coin. */
  private readonly folder = new Folder({ '3d': '1d' });

  use(instruments: readonly Instrument[]): void {
    for (const i of instruments) if (i.venue === 'binance') this.bySymbol[i.kind].set(i.symbol, i);
  }

  private async spot(path: string, signal?: AbortSignal) {
    if (this.spotHost) return fetchJson(this.spotHost + path, { signal, gate: this.gate });
    try {
      const r = await fetchJson(SPOT_DATA + path, { signal, gate: this.gate, retries: 0 });
      this.spotHost = SPOT_DATA;
      return r;
    } catch (e) {
      if (signal?.aborted) throw e;
      const r = await fetchJson(SPOT + path, { signal, gate: this.gate });
      this.spotHost = SPOT;
      return r;
    }
  }

  private futures(path: string, signal?: AbortSignal) {
    return fetchJson(FUTURES + path, { signal, gate: this.gate });
  }

  private get(kind: 'spot' | 'perp', path: string, signal?: AbortSignal) {
    return kind === 'spot' ? this.spot(`/api/v3${path}`, signal) : this.futures(`/fapi/v1${path}`, signal);
  }

  async instruments(signal?: AbortSignal): Promise<Instrument[]> {
    const [spot, perp] = await Promise.allSettled([
      this.spot('/api/v3/exchangeInfo?symbolStatus=TRADING&showPermissionSets=false', signal),
      this.futures('/fapi/v1/exchangeInfo', signal),
    ]);
    // Futures are unavailable in some regions where spot is not. Either is better than neither.
    if (spot.status === 'rejected' && perp.status === 'rejected') throw perp.reason;
    const list = [
      ...(spot.status === 'fulfilled' ? parseBinanceInstruments('spot', spot.value) : []),
      ...(perp.status === 'fulfilled' ? parseBinanceInstruments('perp', perp.value) : []),
    ];
    this.use(list);
    return list;
  }

  bars(inst: Instrument, tf: Timeframe, range: BarRange, signal?: AbortSignal): Promise<Bar[]> {
    return this.folder.bars(inst, tf, range, (t, r) => this.candles(inst, t, r, signal));
  }

  private async candles(
    inst: Instrument,
    tf: Timeframe,
    range: BarRange,
    signal?: AbortSignal,
  ): Promise<Bar[]> {
    const max = inst.kind === 'spot' ? 1000 : 1500;
    const want =
      range.limit ??
      (range.from ? Math.ceil(((range.to ?? Date.now()) - range.from) / timeframeMs(tf)) + 1 : 500);
    const out: Bar[] = [];
    let end = range.to;
    // Pages run backwards from the end, so a canceled or failed later page still leaves the newest bars usable.
    while (out.length < want) {
      const limit = Math.min(max, want - out.length);
      const q = `/klines?symbol=${inst.symbol}&interval=${tf}&limit=${limit}${end ? `&endTime=${end}` : ''}`;
      const page: unknown[][] = await this.get(inst.kind, q, signal);
      if (!page.length) break;
      out.push(...page.map((k) => parseBinanceKline(inst, k)));
      const first = Number(page[0]![0]);
      if (page.length < limit || (range.from !== undefined && first <= range.from)) break;
      end = first - 1;
    }
    const bars = normalizeBars(out);
    return range.from === undefined ? bars : bars.filter((b) => b.time >= range.from!);
  }

  async tickers(kind: 'spot' | 'perp', signal?: AbortSignal): Promise<AssetTick[]> {
    const rows: Json[] = await this.get(kind, '/ticker/24hr', signal);
    return rows.flatMap((r) => {
      const inst = this.bySymbol[kind].get(String(r.symbol));
      return inst
        ? [
            {
              base: inst.base,
              venue: 'binance' as const,
              kind,
              price: px(inst, r.lastPrice),
              change24h: num(r.priceChangePercent) / 100,
              high24h: px(inst, r.highPrice),
              low24h: px(inst, r.lowPrice),
              volume24h: num(r.quoteVolume),
              time: Number(r.closeTime),
            },
          ]
        : [];
    });
  }

  /** Only contracts with a non-default interval are listed; everything else settles every 8 h. */
  private fundingIntervals(signal?: AbortSignal): Promise<Map<string, number>> {
    this.intervals ??= this.futures('/fapi/v1/fundingInfo', signal).then(
      (rows: Json[]) => new Map(rows.map((r) => [String(r.symbol), num(r.fundingIntervalHours)])),
    );
    this.intervals.catch(() => {
      this.intervals = null;
    });
    return this.intervals;
  }

  async derivatives(signal?: AbortSignal): Promise<DerivativesQuote[]> {
    const [premium, tickers, intervals] = await Promise.all([
      this.futures('/fapi/v1/premiumIndex', signal) as Promise<Json[]>,
      this.futures('/fapi/v1/ticker/24hr', signal) as Promise<Json[]>,
      this.fundingIntervals(signal).catch(() => new Map<string, number>()),
    ]);
    const bySymbol = new Map(tickers.map((t) => [String(t.symbol), t]));
    const quotes = premium.flatMap((p): DerivativesQuote[] => {
      const inst = this.bySymbol.perp.get(String(p.symbol));
      const t = bySymbol.get(String(p.symbol));
      if (!inst || !t) return [];
      return [
        {
          base: inst.base,
          venue: 'binance',
          symbol: inst.symbol,
          markPrice: px(inst, p.markPrice),
          indexPrice: px(inst, p.indexPrice) || null,
          openInterest: Number.NaN,
          fundingRate: num(p.lastFundingRate),
          fundingIntervalHours: intervals.get(inst.symbol) || 8,
          nextFundingTime: Number(p.nextFundingTime) || null,
          volume24h: num(t.quoteVolume),
          change24h: num(t.priceChangePercent) / 100,
          time: Number(p.time),
        },
      ];
    });
    quotes.sort((a, b) => b.volume24h - a.volume24h);
    await Promise.all(
      quotes.slice(0, OI_SYMBOLS).map(async (q) => {
        const inst = this.bySymbol.perp.get(q.symbol)!;
        try {
          const r = await this.futures(`/fapi/v1/openInterest?symbol=${q.symbol}`, signal);
          this.oi.set(q.symbol, sz(inst, r.openInterest));
        } catch {
          // Keep the previous reading; one missing symbol must not lose the rest.
        }
      }),
    );
    for (const q of quotes) q.openInterest = (this.oi.get(q.symbol) ?? Number.NaN) * q.markPrice;
    return quotes;
  }

  async openInterestHistory(
    inst: Instrument,
    interval: HistoryInterval,
    limit: number,
    signal?: AbortSignal,
  ): Promise<TimeValue[]> {
    const rows: Json[] = await this.futures(
      `/futures/data/openInterestHist?symbol=${inst.symbol}&period=${interval}&limit=${Math.min(limit, 500)}`,
      signal,
    );
    return rows.map((r) => ({ time: Number(r.timestamp), value: num(r.sumOpenInterestValue) }));
  }

  async fundingHistory(inst: Instrument, days: number, signal?: AbortSignal): Promise<TimeValue[]> {
    const load = async (): Promise<Json[]> => {
      const out: Json[] = [];
      let from = Date.now() - days * DAY;
      for (;;) {
        const page = (await this.futures(
          `/fapi/v1/fundingRate?symbol=${inst.symbol}&startTime=${from}&limit=1000`,
          signal,
        )) as Json[];
        out.push(...page);
        if (page.length < 1000) return out;
        from = Number(page[page.length - 1]!.fundingTime) + 1;
      }
    };
    const [rows, intervals] = await Promise.all([
      load(),
      this.fundingIntervals(signal).catch(() => new Map<string, number>()),
    ]);
    const hours = intervals.get(inst.symbol) || 8;
    return rows.map((r) => ({ time: Number(r.fundingTime), value: fundingPer8h(num(r.fundingRate), hours) }));
  }

  async longShortHistory(
    inst: Instrument,
    interval: HistoryInterval,
    limit: number,
    signal?: AbortSignal,
  ): Promise<LongShortPoint[]> {
    const rows: Json[] = await this.futures(
      `/futures/data/globalLongShortAccountRatio?symbol=${inst.symbol}&period=${interval}&limit=${Math.min(limit, 500)}`,
      signal,
    );
    return rows.map((r) => ({ time: Number(r.timestamp), long: num(r.longAccount) }));
  }

  readonly codec: StreamCodec = {
    route: (req: ChannelRequest) => {
      if (req.type === 'tickers')
        return { url: req.kind === 'spot' ? WS_SPOT : WS_MARKET, topic: '!miniTicker@arr' };
      if (req.type === 'liquidations') return { url: WS_MARKET, topic: '!forceOrder@arr' };
      const s = req.inst.symbol.toLowerCase();
      const spot = req.inst.kind === 'spot';
      switch (req.type) {
        case 'trades':
          return { url: spot ? WS_SPOT : WS_MARKET, topic: `${s}@aggTrade` };
        case 'book':
          return { url: spot ? WS_SPOT : WS_PUBLIC, topic: `${s}@depth@100ms` };
        case 'bar':
          return {
            url: spot ? WS_SPOT : WS_MARKET,
            topic: this.folder.topic(req.tf, (tf) => `${s}@kline_${tf}`),
          };
      }
    },
    frames: (op, topics) => [
      JSON.stringify({
        method: op === 'subscribe' ? 'SUBSCRIBE' : 'UNSUBSCRIBE',
        params: topics,
        id: Date.now() % 1e9,
      }),
    ],
    wireKey: this.folder.wireKey,
    reset: (topic, req) => {
      this.depth.get(topic)?.reset();
      this.folder.restart(req, (i) => (tf, range) => this.candles(i, tf, range));
    },
    // Browsers hide protocol-level pings, so a quiet stream asks for something that gets an answer.
    ping: { everyMs: 30_000, frame: '{"method":"LIST_SUBSCRIPTIONS","id":1}' },
    decode: (m, sink, find) => this.decode(m, sink, find),
  };

  // biome-ignore lint/suspicious/noExplicitAny: external JSON, checked field by field.
  private decode(m: any, sink: StreamSink, find: (topic: string) => ChannelRequest | undefined): void {
    if (Array.isArray(m)) {
      if (m[0]?.e !== '24hrMiniTicker') return;
      const req = find('!miniTicker@arr');
      if (req?.type !== 'tickers') return;
      const ticks: AssetTick[] = [];
      for (const t of m) {
        const inst = this.bySymbol[req.kind].get(t.s);
        if (!inst) continue;
        const open = Number(t.o);
        ticks.push({
          base: inst.base,
          venue: 'binance',
          kind: req.kind,
          price: px(inst, t.c),
          change24h: open ? Number(t.c) / open - 1 : 0,
          high24h: px(inst, t.h),
          low24h: px(inst, t.l),
          volume24h: Number(t.q),
          time: t.E,
        });
      }
      sink.tickers(ticks);
      return;
    }
    switch (m.e) {
      case 'aggTrade': {
        const req = find(`${String(m.s).toLowerCase()}@aggTrade`);
        if (req?.type !== 'trades') return;
        // `m` is "buyer is the maker", so true means a taker sold.
        sink.trades(req.inst, [
          {
            id: `binance-${m.a}`,
            time: m.T,
            price: px(req.inst, m.p),
            size: sz(req.inst, m.q),
            side: m.m ? 'sell' : 'buy',
            venue: 'binance',
          },
        ]);
        return;
      }
      case 'depthUpdate': {
        const topic = `${String(m.s).toLowerCase()}@depth@100ms`;
        const req = find(topic);
        if (req?.type !== 'book') return;
        let sync = this.depth.get(topic);
        if (!sync) {
          const inst = req.inst;
          sync = new DepthSync(
            inst.kind === 'spot',
            () => this.get(inst.kind, `/depth?symbol=${inst.symbol}&limit=1000`) as Promise<DepthSnapshot>,
            {
              snapshot: (b, a, t) => sink.bookSnapshot(inst, levels(inst, b), levels(inst, a), t),
              delta: (b, a, t) => sink.bookDelta(inst, levels(inst, b), levels(inst, a), t),
            },
          );
          this.depth.set(topic, sync);
        }
        sync.push(m as DepthEvent);
        return;
      }
      case 'kline': {
        const k = m.k;
        this.folder.emit(
          `${String(m.s).toLowerCase()}@kline_${k.i}`,
          (i) => ({
            time: k.t,
            open: px(i, k.o),
            high: px(i, k.h),
            low: px(i, k.l),
            close: px(i, k.c),
            volume: sz(i, k.v),
            takerBuyVolume: sz(i, k.V),
          }),
          sink,
          find,
        );
        return;
      }
      case 'forceOrder': {
        const l = this.parseLiquidation(m.o);
        if (l) sink.liquidations([l]);
      }
    }
  }

  private parseLiquidation(o: Json): Liquidation | null {
    const inst = this.bySymbol.perp.get(String(o?.s));
    if (!inst) return null;
    const price = px(inst, o.ap) || px(inst, o.p);
    return {
      id: `binance-${o.s}-${o.T}-${o.q}`,
      time: Number(o.T),
      venue: 'binance',
      base: inst.base,
      // `S` is the side of the closing order: a forced sell closes a long.
      side: o.S === 'SELL' ? 'long' : 'short',
      price,
      notional: price * sz(inst, o.q),
    };
  }
}

export type { DepthEvent, DepthSnapshot };
