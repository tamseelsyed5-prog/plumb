/** Exchanges that supply market data. Order is the stacking/legend order used across the UI. */
export const VENUES = ['binance', 'bybit', 'okx', 'hyperliquid', 'coinbase'] as const;
export type VenueId = (typeof VENUES)[number];

export const PERP_VENUES = ['binance', 'bybit', 'okx', 'hyperliquid'] as const satisfies readonly VenueId[];
export type PerpVenueId = (typeof PERP_VENUES)[number];

export const VENUE_NAMES: Record<VenueId, string> = {
  binance: 'Binance',
  bybit: 'Bybit',
  okx: 'OKX',
  hyperliquid: 'Hyperliquid',
  coinbase: 'Coinbase',
};

export type MarketKind = 'spot' | 'perp';
export type Side = 'buy' | 'sell';
export type PositionSide = 'long' | 'short';

/** One tradable market on one venue, with everything needed to normalize its messages. */
export interface Instrument {
  /** `${venue}:${kind}:${base}`, unique per venue because each base maps to one USD-margined market. */
  key: string;
  venue: VenueId;
  kind: MarketKind;
  /** The venue's own symbol, e.g. `BTCUSDT`, `BTC-USDT-SWAP`, `kPEPE`. */
  symbol: string;
  /** The app's name for the asset. The same on every venue, and never shared by a coin and a stock. */
  base: string;
  /** What is traded. Left out for crypto. */
  assetClass?: AssetClass;
  quote: string;
  /**
   * Units of `base` represented by one unit of the venue's symbol. `1000PEPEUSDT` has 1000: its price is
   * divided by 1000 and its size multiplied by 1000, so every consumer sees plain PEPE.
   */
  multiplier: number;
  /** Venue units per order-book/trade size unit. OKX swaps report contracts; everyone else uses 1. */
  contractSize: number;
  /** Smallest price increment, already divided by `multiplier`. */
  tickSize: number;
}

export interface Bar {
  /** Open time, epoch ms. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Base-asset volume. */
  volume: number;
  /** Base volume bought by takers, when the venue reports it. */
  takerBuyVolume?: number;
}

export interface Trade {
  id: string;
  time: number;
  price: number;
  /** Base-asset size. */
  size: number;
  /** Aggressor side. */
  side: Side;
  venue: VenueId;
}

/** Price and base-asset size. */
export type Level = readonly [price: number, size: number];

export interface BookSnapshot {
  venue: VenueId | 'all';
  time: number;
  /** Best (highest) first. */
  bids: Level[];
  /** Best (lowest) first. */
  asks: Level[];
  /** Best bid and ask before grouping. Grouped levels are rounded apart, so they overstate the spread. */
  best?: readonly [bid: number, ask: number];
  /** Measured before the book was grouped and cut to the rows on screen. */
  near?: NearBook;
}

/** What rests on each side of the middle price, both measured over the same distance. */
export interface NearBook {
  /** That distance, as a share of the price. */
  within: number;
  /** In USD. */
  bids: number;
  asks: number;
}

export interface AssetTick {
  base: string;
  /** Market the price comes from: Binance spot when listed there, otherwise the deepest perpetual. */
  venue: VenueId;
  kind: MarketKind;
  price: number;
  /** Fraction: 0.021 = +2.1%. */
  change24h: number;
  high24h: number;
  low24h: number;
  /** Quote (USD) volume. */
  volume24h: number;
  time: number;
}

export interface Liquidation {
  id: string;
  time: number;
  venue: VenueId;
  base: string;
  /** The side of the position that was closed out, not the side of the closing order. */
  side: PositionSide;
  price: number;
  /** USD notional. */
  notional: number;
}

/** Derivatives state for one base on one venue. */
export interface DerivativesQuote {
  base: string;
  venue: PerpVenueId;
  symbol: string;
  markPrice: number;
  indexPrice: number | null;
  /** USD notional. */
  openInterest: number;
  /** Rate for one funding interval, as a fraction. */
  fundingRate: number;
  fundingIntervalHours: number;
  nextFundingTime: number | null;
  volume24h: number;
  change24h: number;
  time: number;
}

export interface TimeValue {
  time: number;
  value: number;
}

/** Years of prices in little space: one close per day, without gaps. */
export interface DailyCloses {
  /** The day of the first close. */
  first: number;
  closes: number[];
}

export interface LongShortPoint {
  time: number;
  /** Share of accounts net long, 0..1. */
  long: number;
}

export interface LiquidationBucket {
  time: number;
  /** USD notional of liquidated longs/shorts in the bucket. */
  long: number;
  short: number;
}

export type AssetClass = 'crypto' | 'stock' | 'index' | 'commodity' | 'currency';

export interface AssetProfile {
  base: string;
  name: string;
  assetClass: AssetClass;
  /** Position by market cap. Null for assets that only trade as perpetuals (stocks, commodities). */
  rank: number | null;
  sectors: string[];
  price: number;
  marketCap: number | null;
  /** Market cap was derived from a stored supply figure because no live source was reachable. */
  estimated?: boolean;
  fullyDilutedValue: number | null;
  volume24h: number;
  circulatingSupply: number | null;
  totalSupply: number | null;
  maxSupply: number | null;
  change1h: number | null;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
  change90d: number | null;
  change1y: number | null;
  allTimeHigh: number | null;
  allTimeHighTime: number | null;
  /** The shape of the past week, see `shapeOf`. Empty when it is not known. */
  sparkline: number[];
  imageUrl?: string;
}

export interface GlobalStats {
  marketCap: number;
  marketCapChange24h: number;
  volume24h: number;
  btcDominance: number;
  ethDominance: number;
  activeAssets: number;
  time: number;
}

export interface OptionQuote {
  expiry: number;
  strike: number;
  type: 'call' | 'put';
  /** Open interest in base units (contracts of 1 BTC / 1 ETH on Deribit). */
  openInterest: number;
  volume24h: number;
  /** Mark implied volatility as a percentage, e.g. 54.2. */
  markIv: number | null;
}

export interface NewsItem {
  id: string;
  title: string;
  url: string;
  source: string;
  time: number;
  bases: string[];
}

/** Where numbers on screen come from. Shown to the user at all times. */
export type DataMode = 'live' | 'demo';
