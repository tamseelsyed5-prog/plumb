import { type Instrument, TIMEFRAMES, type Timeframe, VENUES } from '@plumb/core';

/**
 * Names on the chart. The engine speaks TradingView's dialect: `BINANCE:BTCUSDT.P` for a perpetual and `60` for an
 * hour. Everything else in the app uses instruments and timeframes from `@plumb/core`.
 */
const NAMES: Record<Timeframe, string> = {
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
  '1d': '1D',
  '3d': '3D',
  '1w': '1W',
  '1M': '1M',
};
const TIMES = new Map<string, Timeframe>(TIMEFRAMES.map((tf) => [NAMES[tf], tf]));
for (const [alias, tf] of [
  ['D', '1d'],
  ['W', '1w'],
  ['M', '1M'],
] as const)
  TIMES.set(alias, tf);

export const CHART_TIMEFRAMES: string[] = TIMEFRAMES.map((tf) => NAMES[tf]);
export const chartTimeframe = (tf: Timeframe): string => NAMES[tf];
export const timeframeOf = (name: string): Timeframe | undefined => TIMES.get(name);

export const tickerOf = (i: Pick<Instrument, 'base' | 'quote' | 'kind'>): string =>
  `${i.base}${i.quote}${i.kind === 'perp' ? '.P' : ''}`;
export const symbolOf = (i: Instrument): string => `${i.venue}:${tickerOf(i)}`;
/** The asset in a chart symbol, for one whose market is not known. */
export const baseOf = (symbol: string): string =>
  symbol.toUpperCase().replace(/^.*:|(USDT|USDC|FDUSD|USD)?(\.P)?$/g, '');

const nameOf = (i: Instrument): [string, Instrument] => [symbolOf(i).toUpperCase(), i];
let markets = new Map<string, Instrument>();
const watchers = new Set<() => void>();
export function setMarkets(all: readonly Instrument[]): void {
  markets = new Map(all.map(nameOf));
  for (const w of watchers) w();
}
export function addMarkets(more: readonly Instrument[]): void {
  setMarkets([...markets.values(), ...more]);
}
export function onMarkets(cb: () => void): () => void {
  watchers.add(cb);
  return () => watchers.delete(cb);
}

/** The instrument behind a chart symbol, whichever way it is capitalized. Bare tickers find the deepest venue. */
export function instrumentOf(symbol: string): Instrument | undefined {
  const s = symbol.toUpperCase();
  if (s.includes(':')) return markets.get(s);
  for (const v of VENUES) {
    const hit = markets.get(`${v}:${s}`.toUpperCase());
    if (hit) return hit;
  }
  return undefined;
}
