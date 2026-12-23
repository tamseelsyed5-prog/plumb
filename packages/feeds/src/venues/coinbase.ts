import type { AssetTick, Bar, Instrument, Level, MarketKind, Timeframe } from '@plumb/core';
import { barOpen, normalizeBars, num, resample, timeframeMs } from '@plumb/core';
import { assetOf } from '../catalog.ts';
import { fetchJson, RequestGate } from '../http.ts';
import {
  type BarRange,
  type ChannelRequest,
  instrumentKey,
  type StreamCodec,
  type StreamSink,
  uniqueByKey,
  type VenueAdapter,
} from './types.ts';

const REST = 'https://api.exchange.coinbase.com';
const WS = 'wss://ws-feed.exchange.coinbase.com';
const MAX_CANDLES = 300;
/** Its oldest candle. Looking for older ones would only take time. */
const OPENED = Date.UTC(2015, 6, 20);
/** One answer in six comes from a server that does not know the current candle yet. */
const LAG_MS = 1_500;

type Json = Record<string, unknown>;

/** The candle sizes Coinbase serves. Everything else is folded from the largest one that divides it. */
const NATIVE: [Timeframe, number][] = [
  ['1d', 86400],
  ['6h', 21600],
  ['1h', 3600],
  ['15m', 900],
  ['5m', 300],
  ['1m', 60],
];
export function coinbaseSource(tf: Timeframe): [Timeframe, number] {
  const ms = timeframeMs(tf);
  return NATIVE.find(([, s]) => ms % (s * 1000) === 0) ?? NATIVE[NATIVE.length - 1]!;
}

export function parseCoinbaseInstruments(rows: Json[]): Instrument[] {
  return uniqueByKey(
    rows
      .filter(
        (p) =>
          p.status === 'online' &&
          !p.trading_disabled &&
          (p.quote_currency === 'USD' || p.quote_currency === 'USDC'),
      )
      .map((p) => {
        const asset = assetOf(String(p.base_currency), 'crypto', 'coinbase');
        return {
          key: instrumentKey('coinbase', 'spot', asset.base),
          venue: 'coinbase' as const,
          kind: 'spot' as const,
          symbol: String(p.id),
          ...asset,
          quote: String(p.quote_currency),
          multiplier: 1,
          contractSize: 1,
          tickSize: num(p.quote_increment) || 0.01,
        };
      }),
  );
}

export class CoinbaseAdapter implements VenueAdapter {
  readonly id = 'coinbase' as const;
  private readonly gate = new RequestGate(4, 120);
  /** Coinbase has no candle stream, so the forming bar is built from trades on top of the last REST candle. */
  private readonly forming = new Map<string, { bar: Bar; at: number }>();
  private readonly bySymbol = new Map<string, Instrument>();

  use(instruments: readonly Instrument[]): void {
    for (const i of instruments) if (i.venue === 'coinbase') this.bySymbol.set(i.symbol, i);
  }

  async instruments(signal?: AbortSignal): Promise<Instrument[]> {
    const list = parseCoinbaseInstruments(await fetchJson(`${REST}/products`, { signal, gate: this.gate }));
    this.use(list);
    return list;
  }

  async tickers(kind: MarketKind, signal?: AbortSignal): Promise<AssetTick[]> {
    if (kind === 'perp') return [];
    const all: Record<string, { stats_24hour?: Json }> = await fetchJson(`${REST}/products/stats`, {
      signal,
      gate: this.gate,
    });
    const time = Date.now();
    return Object.entries(all).flatMap(([symbol, { stats_24hour: s }]): AssetTick[] => {
      const inst = this.bySymbol.get(symbol);
      const price = num(s?.last);
      const open = num(s?.open);
      if (!inst || !s || !(price > 0)) return [];
      return [
        {
          base: inst.base,
          venue: 'coinbase',
          kind,
          price,
          change24h: open ? price / open - 1 : 0,
          high24h: num(s.high),
          low24h: num(s.low),
          volume24h: num(s.volume) * price,
          time,
        },
      ];
    });
  }

  async bars(inst: Instrument, tf: Timeframe, range: BarRange, signal?: AbortSignal): Promise<Bar[]> {
    const [src, seconds] = coinbaseSource(tf);
    const ratio = Math.ceil(timeframeMs(tf) / (seconds * 1000));
    const end = range.to ?? Date.now();
    const wanted = range.from ?? end - (range.limit ?? 500) * timeframeMs(tf);
    const from = barOpen(Math.max(OPENED, wanted), tf);
    // Counted from the end, so that one answer holds all of the newest candles. Two servers may not agree on them.
    const windows: number[] = [];
    for (let t = barOpen(end, src); t >= from; t -= MAX_CANDLES * seconds * 1000) windows.push(t);
    const pages = await Promise.all(
      windows.map((stop) => {
        const start = Math.max(from, stop - (MAX_CANDLES - 1) * seconds * 1000);
        const q = `granularity=${seconds}&start=${new Date(start).toISOString()}&end=${new Date(stop).toISOString()}`;
        return fetchJson(`${REST}/products/${inst.symbol}/candles?${q}`, {
          signal,
          gate: this.gate,
        }) as Promise<number[][]>;
      }),
    );
    // Rows are [seconds, low, high, open, close, volume], newest first.
    const fine = normalizeBars(
      pages.flat().map((r) => ({
        time: r[0]! * 1000,
        low: r[1]!,
        high: r[2]!,
        open: r[3]!,
        close: r[4]!,
        volume: r[5]!,
      })),
    );
    const bars = ratio === 1 && src === tf ? fine : resample(fine, tf);
    const last = bars[bars.length - 1];
    if (last && range.to === undefined) {
      const key = `${inst.symbol}:${tf}`;
      const known = this.forming.get(key);
      this.forming.set(key, { bar: { ...last }, at: Date.now() });
      // The current candle is missing. Its beginning cannot be made up from trades, so ask once more.
      if (last.time < barOpen(end, tf) && Date.now() - (known?.at ?? 0) > 2 * LAG_MS)
        setTimeout(() => this.bars(inst, tf, { limit: 1 }).catch(() => {}), LAG_MS);
    }
    return range.limit ? bars.slice(-range.limit) : bars;
  }

  readonly codec: StreamCodec = {
    route: (req: ChannelRequest) => {
      if (req.type === 'tickers' || req.type === 'liquidations' || req.inst.kind !== 'spot') return null;
      const s = req.inst.symbol;
      if (req.type === 'bar') return { url: WS, topic: `matches|${s}|${req.tf}` };
      return { url: WS, topic: `${req.type === 'book' ? 'level2_batch' : 'matches'}|${s}` };
    },
    // A candle is built from trades, so both use the `matches` channel.
    wireKey: (topic) => topic.split('|').slice(0, 2).join('|'),
    // Trades were missed while the stream was interrupted.
    reset: (_, req) => {
      if (req.type !== 'bar') return;
      const known = this.forming.get(`${req.inst.symbol}:${req.tf}`);
      if (known && Date.now() - known.at > 10_000) this.bars(req.inst, req.tf, { limit: 1 }).catch(() => {});
    },
    frames: (op, topics) => {
      const channels = new Map<string, Set<string>>();
      for (const t of topics) {
        const [name, product] = t.split('|') as [string, string];
        const set = channels.get(name) ?? new Set();
        channels.set(name, set.add(product));
      }
      // One message a second per product, so a quiet market is not mistaken for a dead connection.
      if (op === 'subscribe') channels.set('heartbeat', new Set(topics.map((t) => t.split('|')[1]!)));
      return [
        JSON.stringify({
          type: op,
          channels: [...channels].map(([name, p]) => ({ name, product_ids: [...p] })),
        }),
      ];
    },
    decode: (m, sink, find) => this.decode(m, sink, find),
  };

  // biome-ignore lint/suspicious/noExplicitAny: external JSON, checked field by field.
  private decode(m: any, sink: StreamSink, find: (topic: string) => ChannelRequest | undefined): void {
    const pair = (r: string[]): Level => [Number(r[0]), Number(r[1])];
    if (m.type === 'snapshot' || m.type === 'l2update') {
      const req = find(`level2_batch|${m.product_id}`);
      if (req?.type !== 'book') return;
      if (m.type === 'snapshot') {
        sink.bookSnapshot(req.inst, m.bids.map(pair), m.asks.map(pair), Date.now());
        return;
      }
      const side = (s: string) =>
        (m.changes as string[][]).filter((c) => c[0] === s).map((c): Level => [Number(c[1]), Number(c[2])]);
      sink.bookDelta(req.inst, side('buy'), side('sell'), Date.parse(m.time));
      return;
    }
    if (m.type !== 'match') return;
    const time = Date.parse(m.time);
    const price = Number(m.price);
    const size = Number(m.size);
    const req = find(`matches|${m.product_id}`);
    // `side` is the maker's side, so the aggressor is the opposite.
    if (req?.type === 'trades') {
      sink.trades(req.inst, [
        {
          id: `coinbase-${m.trade_id}`,
          time,
          price,
          size,
          side: m.side === 'buy' ? 'sell' : 'buy',
          venue: 'coinbase',
        },
      ]);
    }
    for (const [key, { bar }] of this.forming) {
      const [symbol, tf] = key.split(':') as [string, Timeframe];
      if (symbol !== m.product_id) continue;
      const watch = find(`matches|${symbol}|${tf}`);
      if (watch?.type !== 'bar') continue;
      const open = barOpen(time, tf);
      if (open > bar.time)
        Object.assign(bar, { time: open, open: price, high: price, low: price, close: price, volume: size });
      else if (open === bar.time) {
        bar.high = Math.max(bar.high, price);
        bar.low = Math.min(bar.low, price);
        bar.close = price;
        bar.volume += size;
      }
      sink.bar(watch.inst, tf, { ...bar });
    }
  }
}
