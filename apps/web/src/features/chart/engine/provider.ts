import type { DataProvider, OHLCV, ProviderInfo, SymbolDescriptor, SymbolInfo } from '@luxalgo/vela/plugin';
import {
  type Bar,
  type Instrument,
  nextBarOpen,
  type Timeframe,
  VENUE_NAMES,
  type VenueId,
} from '@plumb/core';
import { api, feed } from '../../../lib/feed.ts';
import { listOf, queryClient } from '../../../lib/market.ts';
import { reportProblem } from '../state.ts';
import { setLastPrice } from './last.ts';
import { addMarkets, CHART_TIMEFRAMES, instrumentOf, tickerOf, timeframeOf } from './markets.ts';

/** Bars as the exchange reported them, with taker volume, which the chart's own bar type has no field for. */
const seen = new Map<string, Map<number, Bar>>();
const MAX_SERIES = 12;
/**
 * What a chart loads, and once more whenever it is scrolled back to the oldest candle. The longest button for a range,
 * three months of hours, needs 2,160.
 */
export const PAGE_BARS = 2_200;
/** As many as fit into one answer of any exchange. They are drawn while the others are on their way. */
const FIRST_BARS = 280;
function remember(key: string, tf: Timeframe, bars: readonly Bar[]): void {
  const id = `${key}|${tf}`;
  let m = seen.get(id);
  if (!m) {
    m = new Map();
    seen.set(id, m);
    if (seen.size > MAX_SERIES) seen.delete(seen.keys().next().value!);
  }
  for (const b of bars) m.set(b.time, b);
}
export const seenBars = (key: string, tf: Timeframe): ReadonlyMap<number, Bar> | undefined =>
  seen.get(`${key}|${tf}`);

/** Gives the chart engine one exchange's markets, served by the app's own data layer. */
export class VenueProvider implements DataProvider {
  private readonly venue: VenueId;
  private readonly simulated: boolean;

  constructor(venue: VenueId, simulated: boolean) {
    this.venue = venue;
    this.simulated = simulated;
  }

  info(): ProviderInfo {
    return {
      name: this.venue,
      displayName: this.simulated ? `${VENUE_NAMES[this.venue]}, simulated` : VENUE_NAMES[this.venue],
      supportedTimeframes: CHART_TIMEFRAMES,
      capabilities: { enumerate: true, stream: true, symbolInfo: true },
    };
  }

  /** What this exchange lists. The chart asks once, and that may be before the exchange has answered. */
  private list(): Promise<Instrument[]> {
    return queryClient.fetchQuery(listOf(this.venue, feed.mode.mode)).catch(() => []);
  }

  private async find(ticker: string): Promise<Instrument | undefined> {
    const symbol = `${this.venue}:${ticker}`;
    if (!instrumentOf(symbol)) addMarkets(await this.list());
    return instrumentOf(symbol);
  }

  async listSymbols(): Promise<SymbolDescriptor[]> {
    const { mode } = feed.mode;
    const [list, universe] = await Promise.all([
      this.list(),
      // Names make the search friendlier but are not worth failing for.
      queryClient
        .fetchQuery({
          queryKey: ['market', mode, 'universe', null],
          queryFn: () => api.universe(),
          staleTime: 300_000,
        })
        .catch(() => null),
    ]);
    const names = new Map(universe?.data.map((a) => [a.base, a.name]));
    return list.map((i) => ({
      ticker: tickerOf(i),
      description: `${names.get(i.base) ?? i.base} ${i.kind === 'perp' ? 'perpetual' : 'spot'}`,
      type: i.kind === 'perp' ? 'perpetual' : 'spot',
    }));
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
    const i = await this.find(ticker);
    if (!i) return undefined;
    return {
      ticker,
      timezone: 'Etc/UTC',
      session: '24x7',
      mintick: i.tickSize,
      type: 'crypto',
      currency: i.quote,
      basecurrency: i.base,
    };
  }

  async getBars(
    ticker: string,
    timeframe: string,
    range: { from?: number; to?: number; limit?: number },
  ): Promise<OHLCV[]> {
    const i = await this.find(ticker);
    const tf = timeframeOf(timeframe);
    if (!i || !tf) return [];
    const { from, to } = range;
    // A button for a range makes the chart ask for all it may hold, where a page is enough.
    const limit = from === undefined && range.limit ? Math.min(range.limit, PAGE_BARS + 1) : range.limit;
    try {
      const bars = await api.bars({ key: i.key, tf, range: { from, to, limit } });
      remember(i.key, tf, bars);
      reportProblem(i.key, null);
      const end = bars[bars.length - 1];
      if (end && nextBarOpen(end.time, tf) > Date.now()) setLastPrice(i.key, end.close);
      return bars;
    } catch (e) {
      reportProblem(i.key, e);
      throw e;
    }
  }

  async getBarsProgressive(
    ticker: string,
    timeframe: string,
    range: { from?: number; to?: number; limit?: number },
    show: (bars: OHLCV[]) => void,
    { signal }: { signal?: AbortSignal } = {},
  ): Promise<OHLCV[]> {
    const { from, to, limit = PAGE_BARS } = range;
    if (from !== undefined || to !== undefined || limit <= FIRST_BARS)
      return this.getBars(ticker, timeframe, range);
    const newest = await this.getBars(ticker, timeframe, { limit: FIRST_BARS });
    // Whoever is flicking through timeframes has moved on by now.
    if (!newest.length || signal?.aborted) return newest;
    show(newest);
    const before = { to: newest[0]!.time - 1, limit: limit - newest.length };
    const older = await this.getBars(ticker, timeframe, before).catch(() => []);
    return [...older, ...newest];
  }

  subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void): () => void {
    const i = instrumentOf(`${this.venue}:${ticker}`);
    const tf = timeframeOf(timeframe);
    if (!i || !tf) return () => {};
    let last = 0;
    let filling = false;
    const push = (bars: readonly Bar[]) => {
      remember(i.key, tf, bars);
      for (const b of bars) {
        if (b.time < last) continue;
        last = b.time;
        onBar(b);
        setLastPrice(i.key, b.close);
      }
    };
    return feed.subscribe({ type: 'bar', key: i.key, tf }, (bars) => {
      const first = bars[0];
      if (!first || filling) return;
      // The connection was down for longer than a bar: fetch what was missed before going on.
      if (last && first.time > nextBarOpen(last, tf)) {
        filling = true;
        api
          .bars({ key: i.key, tf, range: { from: last, limit: 1_000 } })
          .then(push, () => {})
          .finally(() => {
            filling = false;
            push(bars);
          });
      } else push(bars);
    });
  }
}
