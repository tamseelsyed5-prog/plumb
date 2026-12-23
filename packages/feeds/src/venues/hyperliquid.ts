import type { AssetTick, Bar, DerivativesQuote, Instrument, Level, Timeframe, TimeValue } from '@plumb/core';
import { DAY, fundingPer8h, normalizeBars, num, splitScaledBase, timeframeMs } from '@plumb/core';
import { assetOf } from '../catalog.ts';
import { fetchJson, RequestGate } from '../http.ts';
import { Folder } from './fold.ts';
import {
  type BarRange,
  type ChannelRequest,
  instrumentKey,
  px,
  type StreamCodec,
  type StreamSink,
  sz,
  uniqueByKey,
  type VenueAdapter,
} from './types.ts';

const REST = 'https://api.hyperliquid.xyz/info';
const WS = 'wss://api.hyperliquid.xyz/ws';

type Json = Record<string, unknown>;

/** Perp prices carry at most five significant digits and 6 − szDecimals decimals. */
export function hyperliquidTick(price: number, szDecimals: number): number {
  const bySignificance = price > 0 ? 10 ** (Math.floor(Math.log10(price)) - 4) : 0;
  return Math.max(10 ** (szDecimals - 6), Math.min(1, bySignificance));
}

export function parseHyperliquidInstruments([meta, ctxs]: [{ universe: Json[] }, Json[]]): Instrument[] {
  const out: Instrument[] = [];
  meta.universe.forEach((u, i) => {
    if (u.isDelisted) return;
    const { base, multiplier } = splitScaledBase(String(u.name));
    const asset = assetOf(base, 'crypto', 'hyperliquid');
    out.push({
      key: instrumentKey('hyperliquid', 'perp', asset.base),
      venue: 'hyperliquid',
      kind: 'perp',
      symbol: String(u.name),
      ...asset,
      quote: 'USD',
      multiplier,
      contractSize: 1,
      tickSize: hyperliquidTick(num(ctxs[i]?.markPx), num(u.szDecimals)) / multiplier,
    });
  });
  return uniqueByKey(out);
}

interface Sides {
  bids: Level[];
  asks: Level[];
  time: number;
}
/** Levels per side in the fast stream. */
const TOP_LEVELS = 5;
const DEEP_EVERY_MS = 3_000;

/**
 * Hyperliquid streams either the best five levels twice a second, or twenty levels every few seconds. The first
 * is too shallow and the second too old. So this takes the fast stream and continues it with deeper levels,
 * which are requested now and then.
 */
export class LayeredBook {
  private top: Sides | null = null;
  private deep: Sides | null = null;
  private askedAt = 0;

  /** True when it is time to request the deeper levels again. */
  due(now = Date.now()): boolean {
    if (now - this.askedAt < DEEP_EVERY_MS) return false;
    this.askedAt = now;
    return true;
  }

  add(layer: 'top' | 'deep', book: Sides): Sides {
    this[layer] = book;
    const { top, deep } = this;
    if (!top || !deep) return book;
    if (deep.time >= top.time) return deep;
    const join = (best: Level[], rest: Level[], further: (price: number, edge: number) => boolean) => {
      const edge = best[TOP_LEVELS - 1]?.[0];
      // Fewer than five levels are all there is.
      return edge === undefined ? best : [...best, ...rest.filter(([price]) => further(price, edge))];
    };
    return {
      bids: join(top.bids, deep.bids, (price, edge) => price < edge),
      asks: join(top.asks, deep.asks, (price, edge) => price > edge),
      time: top.time,
    };
  }
}

export class HyperliquidAdapter implements VenueAdapter {
  readonly id = 'hyperliquid' as const;
  private readonly gate = new RequestGate(4, 60);
  private readonly bySymbol = new Map<string, Instrument>();
  private readonly books = new Map<string, LayeredBook>();
  /** There are no 6 h candles, weeks start on Thursdays and months are blocks of 30 days. */
  private readonly folder = new Folder({ '6h': '2h', '1w': '1d', '1M': '1d' });

  use(instruments: readonly Instrument[]): void {
    for (const i of instruments) if (i.venue === 'hyperliquid') this.bySymbol.set(i.symbol, i);
  }

  private info(body: Json, signal?: AbortSignal) {
    return fetchJson(REST, { body, signal, gate: this.gate });
  }

  async instruments(signal?: AbortSignal): Promise<Instrument[]> {
    const list = parseHyperliquidInstruments(await this.info({ type: 'metaAndAssetCtxs' }, signal));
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
    const end = range.to ?? Date.now();
    // The API keeps the latest 5,000 candles and takes a time window rather than a count.
    const start = range.from ?? end - Math.min(range.limit ?? 500, 5000) * timeframeMs(tf);
    const rows: Json[] = await this.info(
      { type: 'candleSnapshot', req: { coin: inst.symbol, interval: tf, startTime: start, endTime: end } },
      signal,
    );
    return normalizeBars(rows.map((k) => this.candle(inst, k)));
  }

  private candle(inst: Instrument, k: Json): Bar {
    return {
      time: Number(k.t),
      open: px(inst, k.o),
      high: px(inst, k.h),
      low: px(inst, k.l),
      close: px(inst, k.c),
      volume: sz(inst, k.v),
    };
  }

  async tickers(kind: 'spot' | 'perp', signal?: AbortSignal): Promise<AssetTick[]> {
    if (kind === 'spot') return [];
    return (await this.derivatives(signal)).map((d) => ({
      base: d.base,
      venue: 'hyperliquid' as const,
      kind,
      price: d.markPrice,
      change24h: d.change24h,
      high24h: Number.NaN,
      low24h: Number.NaN,
      volume24h: d.volume24h,
      time: d.time,
    }));
  }

  async derivatives(signal?: AbortSignal): Promise<DerivativesQuote[]> {
    const [meta, ctxs]: [{ universe: Json[] }, Json[]] = await this.info(
      { type: 'metaAndAssetCtxs' },
      signal,
    );
    const time = Date.now();
    const nextHour = Math.floor(time / 3_600_000 + 1) * 3_600_000;
    return meta.universe.flatMap((u, i): DerivativesQuote[] => {
      const inst = this.bySymbol.get(String(u.name));
      const c = ctxs[i];
      if (!inst || !c) return [];
      const mark = px(inst, c.markPx);
      const prev = px(inst, c.prevDayPx);
      return [
        {
          base: inst.base,
          venue: 'hyperliquid',
          symbol: inst.symbol,
          markPrice: mark,
          indexPrice: px(inst, c.oraclePx) || null,
          openInterest: sz(inst, c.openInterest) * mark,
          fundingRate: num(c.funding),
          fundingIntervalHours: 1,
          nextFundingTime: nextHour,
          volume24h: num(c.dayNtlVlm),
          change24h: prev ? mark / prev - 1 : 0,
          time,
        },
      ];
    });
  }

  /** Funding settles hourly. Eight settlements are summed into one point so it compares with other venues. */
  async fundingHistory(inst: Instrument, days: number, signal?: AbortSignal): Promise<TimeValue[]> {
    const rows: Json[] = [];
    let startTime = Date.now() - days * DAY;
    // At most 500 settlements per request, oldest first.
    for (;;) {
      const page: Json[] = await this.info({ type: 'fundingHistory', coin: inst.symbol, startTime }, signal);
      rows.push(...page);
      if (page.length < 500) break;
      startTime = Number(page[page.length - 1]!.time) + 1;
    }
    const out: TimeValue[] = [];
    let bucket = -1;
    let sum = 0;
    let n = 0;
    const flush = () => {
      if (n) out.push({ time: (bucket + 1) * 28_800_000, value: fundingPer8h(sum / n, 1) });
    };
    for (const r of rows) {
      // Settlements land a few milliseconds after the hour they belong to.
      const b = Math.floor((Number(r.time) - 60_000) / 28_800_000);
      if (b !== bucket) {
        flush();
        bucket = b;
        sum = 0;
        n = 0;
      }
      sum += num(r.fundingRate);
      n++;
    }
    flush();
    return out;
  }

  readonly codec: StreamCodec = {
    route: (req: ChannelRequest) => {
      if (req.type === 'tickers' || req.type === 'liquidations' || req.inst.kind !== 'perp') return null;
      const s = req.inst.symbol;
      if (req.type === 'bar')
        return { url: WS, topic: this.folder.topic(req.tf, (tf) => `candle:${s}:${tf}`) };
      return { url: WS, topic: `${req.type === 'book' ? 'l2Book' : 'trades'}:${s}` };
    },
    // One subscription per message.
    frames: (op, topics) =>
      topics.map((t) => {
        const [type, coin, interval] = t.split(':');
        const more = interval ? { interval } : type === 'l2Book' ? { fast: true } : {};
        return JSON.stringify({ method: op, subscription: { type, coin, ...more } });
      }),
    wireKey: this.folder.wireKey,
    reset: (topic, req) => {
      this.books.delete(topic);
      this.folder.restart(req, (i) => (tf, range) => this.candles(i, tf, range));
    },
    ping: { everyMs: 30_000, frame: '{"method":"ping"}' },
    decode: (m, sink, find) => this.decode(m, sink, find),
  };

  // biome-ignore lint/suspicious/noExplicitAny: external JSON, checked field by field.
  private decode(m: any, sink: StreamSink, find: (topic: string) => ChannelRequest | undefined): void {
    const d = m.data;
    if (m.channel === 'l2Book') {
      const topic = `l2Book:${d.coin}`;
      const req = find(topic);
      if (req?.type !== 'book') return;
      const inst = req.inst;
      const book = this.books.get(topic) ?? new LayeredBook();
      this.books.set(topic, book);
      const show = (layer: 'top' | 'deep', b: { levels: [Json[], Json[]]; time: number }) => {
        const side = (rows: Json[]) => rows.map((r) => [px(inst, r.px), sz(inst, r.sz)] as const);
        const all = book.add(layer, { bids: side(b.levels[0]), asks: side(b.levels[1]), time: b.time });
        sink.bookSnapshot(inst, all.bids, all.asks, all.time);
      };
      show('top', d);
      if (book.due())
        fetchJson(REST, { body: { type: 'l2Book', coin: d.coin }, gate: this.gate, retries: 0 }).then(
          (b) => {
            // The subscription may have ended or started again in the meantime.
            if (this.books.get(topic) === book && find(topic)) show('deep', b);
          },
          () => {},
        );
    } else if (m.channel === 'trades') {
      const req = find(`trades:${d[0]?.coin}`);
      if (req?.type !== 'trades') return;
      sink.trades(
        req.inst,
        // B is a taker buy, A (ask) a taker sell.
        (d as Json[]).map((t) => ({
          id: `hyperliquid-${t.tid}`,
          time: Number(t.time),
          price: px(req.inst, t.px),
          size: sz(req.inst, t.sz),
          side: t.side === 'B' ? 'buy' : 'sell',
          venue: 'hyperliquid',
        })),
      );
    } else if (m.channel === 'candle') {
      this.folder.emit(`candle:${d.s}:${d.i}`, (inst) => this.candle(inst, d), sink, find);
    }
  }
}
