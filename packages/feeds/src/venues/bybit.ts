import type {
  AssetClass,
  AssetTick,
  Bar,
  DerivativesQuote,
  Instrument,
  LongShortPoint,
  Timeframe,
  TimeValue,
} from '@plumb/core';
import { DAY, fundingPer8h, normalizeBars, num, splitScaledBase, timeframeMs } from '@plumb/core';
import { assetOf } from '../catalog.ts';
import { FeedError, fetchJson, RequestGate } from '../http.ts';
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

const REST = 'https://api.bybit.com/v5/market';
const WS = 'wss://stream.bybit.com/v5/public/linear';

type Json = Record<string, unknown>;

const INTERVAL: Record<Timeframe, string> = {
  '1m': '1',
  '3m': '3',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '2h': '120',
  '4h': '240',
  '6h': '360',
  '12h': '720',
  '1d': 'D',
  // Not offered, so it is built from daily candles.
  '3d': '',
  '1w': 'W',
  '1M': 'M',
};
const HISTORY: Record<HistoryInterval, string> = {
  '5m': '5min',
  '15m': '15min',
  '1h': '1h',
  '4h': '4h',
  '1d': '1d',
};
/** `symbolType`. Coins have none, or one that says how new they are. */
const CLASS: Record<string, AssetClass> = {
  stock: 'stock',
  ETF: 'index',
  commodity: 'commodity',
  forex: 'currency',
};

export function parseBybitInstruments(rows: Json[]): Instrument[] {
  const out: Instrument[] = [];
  for (const r of rows) {
    if (r.status !== 'Trading' || r.contractType !== 'LinearPerpetual' || r.quoteCoin !== 'USDT') continue;
    // `baseCoin` drops the scale ("PEPE" for 1000PEPEUSDT), so read it from the symbol.
    const { base, multiplier } = splitScaledBase(String(r.symbol).replace(/USDT$/, ''));
    const asset = assetOf(base, CLASS[String(r.symbolType)], 'bybit');
    const tick = num((r.priceFilter as Json | undefined)?.tickSize);
    out.push({
      key: instrumentKey('bybit', 'perp', asset.base),
      venue: 'bybit',
      kind: 'perp',
      symbol: String(r.symbol),
      ...asset,
      quote: 'USDT',
      multiplier,
      contractSize: 1,
      tickSize: (tick > 0 ? tick : 0.01) / multiplier,
    });
  }
  return uniqueByKey(out);
}

export class BybitAdapter implements VenueAdapter {
  readonly id = 'bybit' as const;
  private readonly gate = new RequestGate(6, 30);
  private readonly bySymbol = new Map<string, Instrument>();
  /** Funding interval in hours, from the instrument list. */
  private readonly hours = new Map<string, number>();
  private readonly folder = new Folder({ '3d': '1d' });

  use(instruments: readonly Instrument[]): void {
    for (const i of instruments) if (i.venue === 'bybit') this.bySymbol.set(i.symbol, i);
  }

  /** Bybit answers 200 with an error code in the body. */
  private async get(path: string, signal?: AbortSignal): Promise<Json> {
    const r = await fetchJson(`${REST}${path}`, { signal, gate: this.gate });
    if (r.retCode !== 0)
      throw new FeedError(r.retCode === 10006 ? 'rate-limit' : 'http', `Bybit: ${r.retMsg}`);
    return r.result as Json;
  }

  async instruments(signal?: AbortSignal): Promise<Instrument[]> {
    const rows: Json[] = [];
    let cursor = '';
    do {
      const r = await this.get(
        `/instruments-info?category=linear&limit=1000${cursor && `&cursor=${encodeURIComponent(cursor)}`}`,
        signal,
      );
      rows.push(...(r.list as Json[]));
      cursor = String(r.nextPageCursor ?? '');
    } while (cursor && rows.length < 5000);
    for (const r of rows) this.hours.set(String(r.symbol), num(r.fundingInterval) / 60);
    const list = parseBybitInstruments(rows);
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
    const want =
      range.limit ??
      (range.from ? Math.ceil(((range.to ?? Date.now()) - range.from) / timeframeMs(tf)) + 1 : 500);
    const out: Bar[] = [];
    let end = range.to;
    while (out.length < want) {
      const limit = Math.min(1000, want - out.length);
      const r = await this.get(
        `/kline?category=linear&symbol=${inst.symbol}&interval=${INTERVAL[tf]}&limit=${limit}${end ? `&end=${end}` : ''}`,
        signal,
      );
      // Newest first.
      const page = r.list as string[][];
      if (!page.length) break;
      for (const k of page)
        out.push({
          time: Number(k[0]),
          open: px(inst, k[1]),
          high: px(inst, k[2]),
          low: px(inst, k[3]),
          close: px(inst, k[4]),
          volume: sz(inst, k[5]),
        });
      const oldest = Number(page[page.length - 1]![0]);
      if (page.length < limit || (range.from !== undefined && oldest <= range.from)) break;
      end = oldest - 1;
    }
    const bars = normalizeBars(out);
    return range.from === undefined ? bars : bars.filter((b) => b.time >= range.from!);
  }

  async tickers(kind: 'spot' | 'perp', signal?: AbortSignal): Promise<AssetTick[]> {
    const r = await this.get(`/tickers?category=${kind === 'spot' ? 'spot' : 'linear'}`, signal);
    const time = Date.now();
    return (r.list as Json[]).flatMap((t) => {
      const symbol = String(t.symbol);
      // Spot markets only serve as a source of prices here, so they are not in the list.
      const spot = kind === 'spot' && symbol.endsWith('USDT') ? splitScaledBase(symbol.slice(0, -4)) : null;
      const market = spot ? { ...spot, ...assetOf(spot.base, 'crypto', 'bybit') } : this.bySymbol.get(symbol);
      if (!market) return [];
      const { multiplier } = market;
      return [
        {
          base: market.base,
          venue: 'bybit' as const,
          kind,
          price: num(t.lastPrice) / multiplier,
          change24h: num(t.price24hPcnt),
          high24h: num(t.highPrice24h) / multiplier,
          low24h: num(t.lowPrice24h) / multiplier,
          volume24h: num(t.turnover24h),
          time,
        },
      ];
    });
  }

  async derivatives(signal?: AbortSignal): Promise<DerivativesQuote[]> {
    const r = await this.get('/tickers?category=linear', signal);
    const time = Date.now();
    return (r.list as Json[]).flatMap((t): DerivativesQuote[] => {
      const inst = this.bySymbol.get(String(t.symbol));
      if (!inst) return [];
      return [
        {
          base: inst.base,
          venue: 'bybit',
          symbol: inst.symbol,
          markPrice: px(inst, t.markPrice),
          indexPrice: px(inst, t.indexPrice) || null,
          openInterest: num(t.openInterestValue),
          fundingRate: num(t.fundingRate),
          fundingIntervalHours: num(t.fundingIntervalHour) || this.hours.get(inst.symbol) || 8,
          nextFundingTime: Number(t.nextFundingTime) || null,
          volume24h: num(t.turnover24h),
          change24h: num(t.price24hPcnt),
          time,
        },
      ];
    });
  }

  async openInterestHistory(
    inst: Instrument,
    interval: HistoryInterval,
    limit: number,
    signal?: AbortSignal,
  ): Promise<TimeValue[]> {
    const rows: Json[] = [];
    let cursor = '';
    while (rows.length < limit) {
      const r = await this.get(
        `/open-interest?category=linear&symbol=${inst.symbol}&intervalTime=${HISTORY[interval]}&limit=200${cursor && `&cursor=${encodeURIComponent(cursor)}`}`,
        signal,
      );
      const page = r.list as Json[];
      rows.push(...page);
      cursor = String(r.nextPageCursor ?? '');
      if (!cursor || !page.length) break;
    }
    const points = rows
      .slice(0, limit)
      .map((r) => ({ time: Number(r.timestamp), value: sz(inst, r.openInterest) }))
      .reverse();
    if (!points.length) return [];
    // History is in coins. Price it with the close of each interval so it is comparable with other venues.
    const tf: Timeframe = interval;
    const bars = await this.bars(
      inst,
      tf,
      { from: points[0]!.time - timeframeMs(tf), to: points[points.length - 1]!.time },
      signal,
    );
    let i = 0;
    let price = bars[0]?.open ?? Number.NaN;
    return points.map((p) => {
      while (i < bars.length && bars[i]!.time + timeframeMs(tf) <= p.time) price = bars[i++]!.close;
      return { time: p.time, value: p.value * price };
    });
  }

  async fundingHistory(inst: Instrument, days: number, signal?: AbortSignal): Promise<TimeValue[]> {
    const from = Date.now() - days * DAY;
    const rows: Json[] = [];
    let end = Date.now();
    // At most 200 settlements per request, newest first.
    while (end > from) {
      const page = (
        await this.get(
          `/funding/history?category=linear&symbol=${inst.symbol}&startTime=${from}&endTime=${end}&limit=200`,
          signal,
        )
      ).list as Json[];
      rows.push(...page);
      if (page.length < 200) break;
      end = Number(page[page.length - 1]!.fundingRateTimestamp) - 1;
    }
    const hours = this.hours.get(inst.symbol) || 8;
    return rows
      .map((x) => ({ time: Number(x.fundingRateTimestamp), value: fundingPer8h(num(x.fundingRate), hours) }))
      .reverse();
  }

  async longShortHistory(
    inst: Instrument,
    interval: HistoryInterval,
    limit: number,
    signal?: AbortSignal,
  ): Promise<LongShortPoint[]> {
    const r = await this.get(
      `/account-ratio?category=linear&symbol=${inst.symbol}&period=${HISTORY[interval]}&limit=${Math.min(limit, 500)}`,
      signal,
    );
    return (r.list as Json[]).map((x) => ({ time: Number(x.timestamp), long: num(x.buyRatio) })).reverse();
  }

  readonly codec: StreamCodec = {
    route: (req: ChannelRequest) => {
      if (req.type === 'tickers' || !req.inst || req.inst.kind !== 'perp') return null;
      const s = req.inst.symbol;
      switch (req.type) {
        case 'trades':
          return { url: WS, topic: `publicTrade.${s}` };
        case 'book':
          return { url: WS, topic: `orderbook.200.${s}` };
        case 'bar':
          return { url: WS, topic: this.folder.topic(req.tf, (tf) => `kline.${INTERVAL[tf]}.${s}`) };
        case 'liquidations':
          return { url: WS, topic: `allLiquidation.${s}` };
      }
    },
    // At most 10 topics per request.
    frames: (op, topics) => {
      const out: string[] = [];
      for (let i = 0; i < topics.length; i += 10)
        out.push(JSON.stringify({ op, args: topics.slice(i, i + 10) }));
      return out;
    },
    wireKey: this.folder.wireKey,
    reset: (_, req) => this.folder.restart(req, (i) => (tf, range) => this.candles(i, tf, range)),
    ping: { everyMs: 20_000, frame: '{"op":"ping"}' },
    decode: (m, sink, find) => this.decode(m, sink, find),
  };

  // biome-ignore lint/suspicious/noExplicitAny: external JSON, checked field by field.
  private decode(m: any, sink: StreamSink, find: (topic: string) => ChannelRequest | undefined): void {
    if (typeof m.topic !== 'string') return;
    if (m.topic.startsWith('kline.')) {
      for (const k of m.data as Json[])
        this.folder.emit(
          m.topic,
          (inst) => ({
            time: Number(k.start),
            open: px(inst, k.open),
            high: px(inst, k.high),
            low: px(inst, k.low),
            close: px(inst, k.close),
            volume: sz(inst, k.volume),
          }),
          sink,
          find,
        );
      return;
    }
    const req = find(m.topic);
    if (!req || req.type === 'tickers' || !req.inst) return;
    const inst = req.inst;
    switch (req.type) {
      case 'book': {
        const b = levels(inst, m.data.b);
        const a = levels(inst, m.data.a);
        // `u: 1` means the service restarted and this delta is really a snapshot.
        if (m.type === 'snapshot' || m.data.u === 1) sink.bookSnapshot(inst, b, a, m.ts);
        else sink.bookDelta(inst, b, a, m.ts);
        return;
      }
      case 'trades':
        sink.trades(
          inst,
          (m.data as Json[]).map((t) => ({
            id: `bybit-${t.i}`,
            time: Number(t.T),
            price: px(inst, t.p),
            size: sz(inst, t.v),
            side: t.S === 'Buy' ? 'buy' : 'sell',
            venue: 'bybit',
          })),
        );
        return;
      case 'liquidations':
        sink.liquidations(
          (m.data as Json[]).map((l) => {
            const price = px(inst, l.p);
            return {
              id: `bybit-${l.s}-${l.T}-${l.v}`,
              time: Number(l.T),
              venue: 'bybit' as const,
              base: inst.base,
              // Unlike Binance, `S` here is the side of the position: "Buy" is a long that was liquidated.
              side: l.S === 'Buy' ? ('long' as const) : ('short' as const),
              price,
              notional: price * sz(inst, l.v),
            };
          }),
        );
    }
  }
}
