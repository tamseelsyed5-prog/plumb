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

const REST = 'https://www.okx.com/api/v5';
// OKX documents port 8443, which many company networks block. It answers on the usual one as well.
const WS_PUBLIC = 'wss://ws.okx.com/ws/v5/public';
const WS_BUSINESS = 'wss://ws.okx.com/ws/v5/business';

type Json = Record<string, unknown>;

/** From 6 h up OKX defaults to Hong Kong days; the `utc` variants line up with every other venue. */
const BAR: Record<Timeframe, string> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1H',
  '2h': '2H',
  '4h': '4H',
  '6h': '6Hutc',
  '12h': '12Hutc',
  '1d': '1Dutc',
  '3d': '3Dutc',
  '1w': '1Wutc',
  '1M': '1Mutc',
};
const PERIOD: Record<HistoryInterval, string> = {
  '5m': '5m',
  '15m': '15m',
  '1h': '1H',
  '4h': '4H',
  '1d': '1Dutc',
};
/** The most candles OKX sends at once. */
const PAGE = 300;
/** Pages ask for a few less than that, because this computer's clock may be some candles behind. */
const SLACK = 10;
const PAGES_AT_ONCE = 6;
/** How many of the newest candles have an address of their own, with a more generous limit. */
const RECENT = 1_400;

/** `instCategory`: what the contract is on. 1 is crypto and 6 is bonds, which count as an index here. */
const CLASS: Record<string, AssetClass> = { '3': 'stock', '4': 'commodity', '5': 'currency', '6': 'index' };

export function parseOkxInstruments(rows: Json[]): Instrument[] {
  const out: Instrument[] = [];
  for (const r of rows) {
    if (r.state !== 'live' || r.ctType !== 'linear' || r.settleCcy !== 'USDT') continue;
    const { base, multiplier } = splitScaledBase(String(r.instId).split('-')[0]!);
    const asset = assetOf(base, CLASS[String(r.instCategory)], 'okx');
    const tick = num(r.tickSz);
    out.push({
      key: instrumentKey('okx', 'perp', asset.base),
      venue: 'okx',
      kind: 'perp',
      symbol: String(r.instId),
      ...asset,
      quote: 'USDT',
      multiplier,
      // One contract is `ctVal × ctMult` coins, and every OKX swap size is in contracts.
      contractSize: (num(r.ctVal) || 1) * (num(r.ctMult) || 1),
      tickSize: (tick > 0 ? tick : 0.01) / multiplier,
    });
  }
  return uniqueByKey(out);
}

const candle = (inst: Instrument, k: unknown[]): Bar => ({
  time: Number(k[0]),
  open: px(inst, k[1]),
  high: px(inst, k[2]),
  low: px(inst, k[3]),
  close: px(inst, k[4]),
  // Column 6 is coins; column 5 is contracts.
  volume: Number(k[6]) * inst.multiplier,
});

export class OkxAdapter implements VenueAdapter {
  readonly id = 'okx' as const;
  // Public endpoints allow 20 requests per 2 s.
  private readonly gate = new RequestGate(4, 110);
  private readonly bySymbol = new Map<string, Instrument>();
  private readonly hours = new Map<string, number>();

  use(instruments: readonly Instrument[]): void {
    for (const i of instruments) if (i.venue === 'okx') this.bySymbol.set(i.symbol, i);
  }

  private async get(path: string, signal?: AbortSignal): Promise<unknown[]> {
    const r = await fetchJson(`${REST}${path}`, { signal, gate: this.gate });
    if (r.code !== '0') throw new FeedError(r.code === '50011' ? 'rate-limit' : 'http', `OKX: ${r.msg}`);
    return r.data as unknown[];
  }

  async instruments(signal?: AbortSignal): Promise<Instrument[]> {
    const list = parseOkxInstruments((await this.get('/public/instruments?instType=SWAP', signal)) as Json[]);
    this.use(list);
    return list;
  }

  async bars(inst: Instrument, tf: Timeframe, range: BarRange, signal?: AbortSignal): Promise<Bar[]> {
    const step = timeframeMs(tf);
    const from = range.from ?? (range.to ?? Date.now()) - ((range.limit ?? 500) + SLACK) * step;
    const recent = Date.now() - RECENT * step;
    /** Everything after one moment up to and including another, or up to the present. */
    const between = async (after: number, until?: number) => {
      // Their `before` and `after` are the other way round, because their lists run backwards.
      const ends = `&before=${after}${until === undefined ? '' : `&after=${until + 1}`}`;
      const path = after >= recent ? 'candles' : 'history-candles';
      const rows = await this.get(
        `/market/${path}?instId=${inst.symbol}&bar=${BAR[tf]}&limit=${PAGE}${ends}`,
        signal,
      );
      return (rows as unknown[][]).map((k) => candle(inst, k));
    };
    const out: Bar[] = [];
    let end = range.to;
    do {
      // Where each page begins and ends is known beforehand, so nobody has to wait for them one after another.
      const asked: Promise<Bar[]>[] = [];
      do {
        const start: number = (end ?? Date.now()) - (PAGE - SLACK) * step;
        asked.push(between(start > from ? start : from - 1, end));
        end = start;
      } while (end > from && asked.length < PAGES_AT_ONCE);
      const pages = await Promise.all(asked);
      out.push(...pages.flat());
      // The market is younger than that.
      if (!pages.at(-1)!.length) break;
    } while (end > from);
    const bars = normalizeBars(out);
    return range.limit ? bars.slice(-range.limit) : bars;
  }

  async tickers(kind: 'spot' | 'perp', signal?: AbortSignal): Promise<AssetTick[]> {
    const rows = (await this.get(
      `/market/tickers?instType=${kind === 'spot' ? 'SPOT' : 'SWAP'}`,
      signal,
    )) as Json[];
    return rows.flatMap((t) => {
      const [raw, quote] = String(t.instId).split('-');
      const listed = this.bySymbol.get(String(t.instId));
      // Spot markets only serve as a source of prices here, so they are not in the list.
      const spot = kind === 'spot' && quote === 'USDT' ? splitScaledBase(raw!) : undefined;
      const market = listed ?? (spot && { ...spot, ...assetOf(spot.base, 'crypto', 'okx') });
      if (!market) return [];
      const { multiplier } = market;
      const price = num(t.last) / multiplier;
      const open = num(t.open24h) / multiplier;
      return [
        {
          base: market.base,
          venue: 'okx' as const,
          kind,
          price,
          change24h: open ? price / open - 1 : 0,
          high24h: num(t.high24h) / multiplier,
          low24h: num(t.low24h) / multiplier,
          volume24h: kind === 'spot' ? num(t.volCcy24h) : num(t.volCcy24h) * multiplier * price,
          time: Number(t.ts),
        },
      ];
    });
  }

  async derivatives(signal?: AbortSignal): Promise<DerivativesQuote[]> {
    const [oi, tickers, funding, marks] = (await Promise.all([
      this.get('/public/open-interest?instType=SWAP', signal),
      this.get('/market/tickers?instType=SWAP', signal),
      this.get('/public/funding-rate?instId=ANY', signal),
      this.get('/public/mark-price?instType=SWAP', signal),
    ])) as [Json[], Json[], Json[], Json[]];
    const index = (rows: Json[]) => new Map(rows.map((r) => [String(r.instId), r]));
    const [tick, fund, mark] = [index(tickers), index(funding), index(marks)];
    return oi.flatMap((o): DerivativesQuote[] => {
      const inst = this.bySymbol.get(String(o.instId));
      const t = tick.get(String(o.instId));
      if (!inst || !t) return [];
      const f = fund.get(inst.symbol);
      const last = px(inst, t.last);
      const price = px(inst, mark.get(inst.symbol)?.markPx) || last;
      const open = px(inst, t.open24h);
      const [at, next] = [Number(f?.fundingTime), Number(f?.nextFundingTime)];
      const hours = next > at ? (next - at) / 3_600_000 : 8;
      this.hours.set(inst.symbol, hours);
      return [
        {
          base: inst.base,
          venue: 'okx',
          symbol: inst.symbol,
          markPrice: price,
          indexPrice: null,
          openInterest: num(o.oiCcy) * inst.multiplier * price,
          fundingRate: num(f?.fundingRate),
          fundingIntervalHours: hours,
          nextFundingTime: at || null,
          volume24h: num(t.volCcy24h) * inst.multiplier * last,
          change24h: open ? last / open - 1 : 0,
          time: Number(t.ts),
        },
      ];
    });
  }

  /** Trading statistics come in pages of 100 rows, newest first. */
  private async statistics(
    name: string,
    inst: Instrument,
    interval: HistoryInterval,
    limit: number,
    signal?: AbortSignal,
  ): Promise<string[][]> {
    const rows: string[][] = [];
    let end = '';
    while (rows.length < limit) {
      const page = (await this.get(
        `/rubik/stat/contracts/${name}?instId=${inst.symbol}&period=${PERIOD[interval]}&limit=100${end && `&end=${end}`}`,
        signal,
      )) as string[][];
      rows.push(...page);
      if (page.length < 100) break;
      end = page[page.length - 1]![0]!;
    }
    return rows.slice(0, limit).reverse();
  }

  async openInterestHistory(
    inst: Instrument,
    interval: HistoryInterval,
    limit: number,
    signal?: AbortSignal,
  ): Promise<TimeValue[]> {
    // [time, contracts, coins, USD]
    const rows = await this.statistics('open-interest-history', inst, interval, limit, signal);
    return rows.map((r) => ({ time: Number(r[0]), value: num(r[3]) }));
  }

  async fundingHistory(inst: Instrument, days: number, signal?: AbortSignal): Promise<TimeValue[]> {
    const from = Date.now() - days * DAY;
    const rows: Json[] = [];
    let after = '';
    // At most 400 settlements per request, newest first.
    for (;;) {
      const page = (await this.get(
        `/public/funding-rate-history?instId=${inst.symbol}&limit=400${after && `&after=${after}`}`,
        signal,
      )) as Json[];
      rows.push(...page);
      const oldest = Number(page[page.length - 1]?.fundingTime);
      if (page.length < 400 || oldest <= from) break;
      after = String(oldest);
    }
    const points = rows
      .map((r) => ({ time: Number(r.fundingTime), rate: num(r.realizedRate) }))
      .filter((p) => p.time >= from)
      .reverse();
    // The interval can change over a contract's life, so measure it from the settlements themselves.
    return points.map((p, i) => {
      const other = points[i + 1] ?? points[i - 1];
      const hours = other
        ? Math.round(Math.abs(other.time - p.time) / 3_600_000) || 8
        : (this.hours.get(inst.symbol) ?? 8);
      return { time: p.time, value: fundingPer8h(p.rate, hours) };
    });
  }

  async longShortHistory(
    inst: Instrument,
    interval: HistoryInterval,
    limit: number,
    signal?: AbortSignal,
  ): Promise<LongShortPoint[]> {
    const name = 'long-short-account-ratio-contract';
    return (await this.statistics(name, inst, interval, limit, signal)).map((r) => {
      const ratio = num(r[1]);
      return { time: Number(r[0]), long: ratio / (1 + ratio) };
    });
  }

  readonly codec: StreamCodec = {
    route: (req: ChannelRequest) => {
      if (req.type === 'liquidations') return { url: WS_PUBLIC, topic: 'liquidation-orders:SWAP' };
      if (req.type === 'tickers' || req.inst.kind !== 'perp') return null;
      const s = req.inst.symbol;
      switch (req.type) {
        case 'trades':
          return { url: WS_PUBLIC, topic: `trades:${s}` };
        case 'book':
          return { url: WS_PUBLIC, topic: `books:${s}` };
        case 'bar':
          return { url: WS_BUSINESS, topic: `candle${BAR[req.tf]}:${s}` };
      }
    },
    frames: (op, topics) => [
      JSON.stringify({
        op,
        args: topics.map((t) => {
          const [channel, id] = t.split(':') as [string, string];
          return id === 'SWAP' ? { channel, instType: 'SWAP' } : { channel, instId: id };
        }),
      }),
    ],
    // Plain text, answered with "pong".
    ping: { everyMs: 20_000, frame: 'ping' },
    decode: (m, sink, find) => this.decode(m, sink, find),
  };

  // biome-ignore lint/suspicious/noExplicitAny: external JSON, checked field by field.
  private decode(m: any, sink: StreamSink, find: (topic: string) => ChannelRequest | undefined): void {
    if (!m.arg || !Array.isArray(m.data)) return;
    const req = find(`${m.arg.channel}:${m.arg.instId ?? m.arg.instType}`);
    if (!req) return;
    if (req.type === 'liquidations') {
      for (const row of m.data as Json[]) {
        const inst = this.bySymbol.get(String(row.instId));
        if (!inst) continue;
        sink.liquidations(
          (row.details as Json[]).map((d) => {
            const price = px(inst, d.bkPx);
            // In one-way mode `posSide` is "net" and only the order side tells: a forced sell closes a long.
            const long = d.posSide === 'long' || (d.posSide !== 'short' && d.side === 'sell');
            return {
              id: `okx-${row.instId}-${d.ts}-${d.sz}`,
              time: Number(d.ts),
              venue: 'okx' as const,
              base: inst.base,
              side: long ? ('long' as const) : ('short' as const),
              price,
              notional: price * sz(inst, d.sz),
            };
          }),
        );
      }
      return;
    }
    if (req.type === 'tickers') return;
    const inst = req.inst;
    if (req.type === 'book') {
      for (const d of m.data) {
        const b = levels(inst, d.bids);
        const a = levels(inst, d.asks);
        if (m.action === 'snapshot') sink.bookSnapshot(inst, b, a, Number(d.ts));
        else sink.bookDelta(inst, b, a, Number(d.ts));
      }
    } else if (req.type === 'trades') {
      sink.trades(
        inst,
        (m.data as Json[]).map((t) => ({
          id: `okx-${t.tradeId}`,
          time: Number(t.ts),
          price: px(inst, t.px),
          size: sz(inst, t.sz),
          side: t.side === 'buy' ? 'buy' : 'sell',
          venue: 'okx',
        })),
      );
    } else {
      for (const k of m.data) sink.bar(inst, req.tf, candle(inst, k));
    }
  }
}
