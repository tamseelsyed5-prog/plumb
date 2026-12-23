import type {
  AssetProfile,
  AssetTick,
  Bar,
  BookSnapshot,
  DailyCloses,
  DataMode,
  DerivativesQuote,
  GlobalStats,
  Instrument,
  Liquidation,
  LiquidationBucket,
  LongShortPoint,
  MarketKind,
  NewsItem,
  OptionQuote,
  PerpVenueId,
  Technicals,
  Timeframe,
  TimeValue,
  Trade,
  VenueId,
} from '@plumb/core';
import type { BarRange, HistoryInterval } from './venues/types.ts';

/** Something that changes continuously. The UI subscribes; the engine batches and conflates. */
export type Topic =
  | { type: 'tickers' }
  | { type: 'derivatives' }
  | { type: 'liquidations' }
  | { type: 'trades'; base: string; kind: MarketKind }
  | { type: 'book'; base: string; kind: MarketKind; venue: VenueId | 'all'; step: number; depth: number }
  | { type: 'bar'; key: string; tf: Timeframe };
export type TopicType = Topic['type'];

export interface TopicPayload {
  /** Only assets that changed. */
  tickers: AssetTick[];
  derivatives: DerivativesQuote[];
  /** New since the last message, oldest first. */
  liquidations: Liquidation[];
  trades: Trade[];
  book: BookSnapshot;
  /** Usually one bar; two when a bar closed and the next one opened in the same interval. */
  bar: Bar[];
}

export const topicKey = (t: Topic): string => {
  switch (t.type) {
    case 'trades':
      return `trades:${t.kind}:${t.base}`;
    case 'book':
      return `book:${t.kind}:${t.base}:${t.venue}:${t.step}:${t.depth}`;
    case 'bar':
      return `bar:${t.key}:${t.tf}`;
    default:
      return t.type;
  }
};

/** A payload, or a function that builds it when the batch is sent. Order books use the latter to skip unseen states. */
export type Emit<T extends TopicType = TopicType> = (
  payload: TopicPayload[T] | (() => TopicPayload[T] | null),
) => void;

/** A result together with where it came from and when, so every panel can say so. */
export interface Sourced<T> {
  data: T;
  via: string;
  asOf: number;
  /** For figures that had to be recorded as they happened: when recording began. */
  since?: number;
}

export interface VenueSeries<T> {
  venue: PerpVenueId;
  points: T[];
  /** Set when this venue failed while others answered. */
  error?: string;
}

/** Request/response data. Every method takes one JSON argument so it can cross a worker or HTTP boundary unchanged. */
export interface DataApi {
  /** One exchange at a time, so that a slow one holds up nobody who does not need it. */
  instruments(q: { venue: VenueId }): Promise<Instrument[]>;
  universe(): Promise<Sourced<AssetProfile[]>>;
  global(): Promise<Sourced<GlobalStats>>;
  derivatives(): Promise<Sourced<DerivativesQuote[]>>;
  /** For the assets most people look at. */
  technicals(): Promise<Sourced<Record<string, Technicals>>>;
  /** The same for any other asset. */
  assetTechnicals(q: { base: string }): Promise<Sourced<Technicals>>;
  bars(q: { key: string; tf: Timeframe; range: BarRange }): Promise<Bar[]>;
  /** As far back as the oldest connected market goes, for readings that need years of prices. */
  dailyCloses(q: { base: string }): Promise<Sourced<DailyCloses>>;
  openInterestHistory(q: {
    base: string;
    interval: HistoryInterval;
    limit: number;
  }): Promise<VenueSeries<TimeValue>[]>;
  /** Every settlement over the last `days`, normalized to 8 h. Exchanges keep about three months. */
  fundingHistory(q: { base: string; days: number }): Promise<VenueSeries<TimeValue>[]>;
  longShortHistory(q: {
    base: string;
    interval: HistoryInterval;
    limit: number;
  }): Promise<VenueSeries<LongShortPoint>[]>;
  /** `base: null` covers the whole market. */
  liquidationHistory(q: {
    base: string | null;
    interval: HistoryInterval;
    limit: number;
  }): Promise<Sourced<LiquidationBucket[]>>;
  /** The last ones, newest at the end. */
  recentLiquidations(): Promise<Sourced<Liquidation[]>>;
  options(q: { base: string }): Promise<Sourced<OptionQuote[]>>;
  /** 0–100, daily, oldest first. */
  fearGreed(q: { days: number }): Promise<Sourced<TimeValue[]>>;
  news(): Promise<Sourced<NewsItem[]>>;
}
export type ApiMethod = keyof DataApi;

export interface VenueStatus {
  venue: VenueId;
  state: 'live' | 'connecting' | 'offline' | 'idle';
  messagesPerSecond: number;
  /** Last failure, in plain words. */
  error?: string;
  /** Set when only this half of the exchange can be reached. Some countries allow spot markets but not futures. */
  only?: MarketKind;
}

export interface DataSource {
  readonly mode: DataMode;
  readonly api: DataApi;
  subscribe<T extends Topic>(topic: T, emit: Emit<T['type']>): () => void;
  status(): VenueStatus[];
  /** The network came back or the tab woke up: reconnect without waiting. */
  nudge(): void;
  close(): void;
}
