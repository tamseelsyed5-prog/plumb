import type {
  AssetTick,
  Bar,
  DerivativesQuote,
  Instrument,
  Level,
  Liquidation,
  LongShortPoint,
  Timeframe,
  TimeValue,
  Trade,
  VenueId,
} from '@plumb/core';

export interface BarRange {
  /** Epoch ms, inclusive. */
  from?: number;
  to?: number;
  limit?: number;
}

/** Resolutions at which venues publish open interest and positioning history. */
export const HISTORY_INTERVALS = ['5m', '15m', '1h', '4h', '1d'] as const;
export type HistoryInterval = (typeof HISTORY_INTERVALS)[number];

export type ChannelRequest =
  | { type: 'tickers'; kind: 'spot' | 'perp' }
  | { type: 'trades'; inst: Instrument }
  | { type: 'book'; inst: Instrument }
  | { type: 'bar'; inst: Instrument; tf: Timeframe }
  /** `inst` is required by venues that only publish liquidations per symbol. */
  | { type: 'liquidations'; inst?: Instrument };

/** Where decoded messages go. All prices and sizes are already in plain base units. */
export interface StreamSink {
  tickers(ticks: AssetTick[]): void;
  trades(inst: Instrument, trades: Trade[]): void;
  bookSnapshot(inst: Instrument, bids: Level[], asks: Level[], time: number): void;
  bookDelta(inst: Instrument, bids: Level[], asks: Level[], time: number): void;
  bar(inst: Instrument, tf: Timeframe, bar: Bar): void;
  liquidations(items: Liquidation[]): void;
}

/** How to speak to a venue's WebSocket. Connections, retries and bookkeeping live in `VenueStream`. */
export interface StreamCodec {
  /** Socket and topic for a request, or null when the venue does not offer it. */
  route(req: ChannelRequest): { url: string; topic: string } | null;
  /** Frames that (un)subscribe a batch of topics. */
  frames(op: 'subscribe' | 'unsubscribe', topics: string[]): string[];
  // biome-ignore lint/suspicious/noExplicitAny: external JSON, checked field by field.
  decode(message: any, sink: StreamSink, find: (topic: string) => ChannelRequest | undefined): void;
  /** Topics that share one subscription on the wire return the same key. Defaults to the topic itself. */
  wireKey?(topic: string): string;
  /** Called when a topic (re)starts, so stateful decoders can reset. */
  reset?(topic: string, req: ChannelRequest): void;
  ping?: { everyMs: number; frame: string };
}

export interface VenueAdapter {
  readonly id: VenueId;
  readonly codec: StreamCodec;
  /** Finds instruments by the venue's own symbol while decoding all-market streams. */
  use(instruments: readonly Instrument[]): void;
  instruments(signal?: AbortSignal): Promise<Instrument[]>;
  bars(inst: Instrument, tf: Timeframe, range: BarRange, signal?: AbortSignal): Promise<Bar[]>;
  /** Last prices for every market of a kind in one request. A fallback for when the ticker stream is unavailable. */
  tickers?(kind: 'spot' | 'perp', signal?: AbortSignal): Promise<AssetTick[]>;
  /** Mark, open interest, funding and volume for all perpetuals. */
  derivatives?(signal?: AbortSignal): Promise<DerivativesQuote[]>;
  /** USD open interest, oldest first. */
  openInterestHistory?(
    inst: Instrument,
    interval: HistoryInterval,
    limit: number,
    signal?: AbortSignal,
  ): Promise<TimeValue[]>;
  /** Settled funding over the last `days`, normalized to 8 h, oldest first. */
  fundingHistory?(inst: Instrument, days: number, signal?: AbortSignal): Promise<TimeValue[]>;
  longShortHistory?(
    inst: Instrument,
    interval: HistoryInterval,
    limit: number,
    signal?: AbortSignal,
  ): Promise<LongShortPoint[]>;
}

export const instrumentKey = (venue: VenueId, kind: 'spot' | 'perp', base: string): string =>
  `${venue}:${kind}:${base}`;

/** Two markets for one asset on a venue (USDT and USDC, say): keep the first quote in this order. */
const QUOTE_ORDER = ['USDT', 'USD', 'USDC', 'FDUSD'];
export function uniqueByKey(list: Instrument[]): Instrument[] {
  const best = new Map<string, Instrument>();
  const rank = (i: Instrument) => {
    const r = QUOTE_ORDER.indexOf(i.quote);
    // A plain listing beats a scaled one: SHIB over 1000SHIB if both exist.
    return (r < 0 ? 99 : r) * 10 + (i.multiplier === 1 ? 0 : 1);
  };
  for (const i of list) {
    const cur = best.get(i.key);
    if (!cur || rank(i) < rank(cur)) best.set(i.key, i);
  }
  return [...best.values()];
}

/** Venue price/size to plain base units. */
export const px = (inst: Instrument, v: unknown): number => Number(v) / inst.multiplier;
export const sz = (inst: Instrument, v: unknown): number => Number(v) * inst.contractSize * inst.multiplier;
export const levels = (inst: Instrument, rows: readonly (readonly unknown[])[]): Level[] =>
  rows.map((r) => [px(inst, r[0]), sz(inst, r[1])] as const);
