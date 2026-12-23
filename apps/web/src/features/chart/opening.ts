import type { Instrument } from '@plumb/core';
import { type MarketIndex, mainMarket } from '../../lib/market.ts';
import { baseOf, instrumentOf } from './engine/markets.ts';

export interface Opening {
  market: Instrument;
  /** False when the saved layout shows this market anyway. */
  replaces: boolean;
}

/**
 * The market the chart opens with. Null when nobody trades the asset, undefined while that cannot be said yet.
 *
 * An exchange that someone chose is waited for. Only where it cannot be reached does the asset's main market take
 * its place, so the chart is never empty because of one exchange.
 */
export function openingOf(
  index: MarketIndex,
  /** From the address: an asset, and the market if it names one. */
  { base, key }: { base?: string; key?: string | null },
  /** The symbol on the chart that was open last. It counts when the address names no asset. */
  last: string | null,
): Opening | null | undefined {
  const awaits = (market: string) =>
    (index.pending as readonly string[]).includes(market.split(':')[0]!.toLowerCase());
  const main = (asset: string): Opening | null | undefined => {
    const market = mainMarket(index, asset);
    return market && { market, replaces: true };
  };
  if (base) {
    const chosen = key && index.byKey.get(key);
    if (chosen) return { market: chosen, replaces: true };
    return key && awaits(key) ? undefined : main(base);
  }
  if (last) {
    const market = instrumentOf(last);
    if (market) return { market, replaces: false };
    if (awaits(last)) return undefined;
    const other = main(baseOf(last));
    if (other !== null) return other;
  }
  const bitcoin = main('BTC');
  return bitcoin === null ? { market: index.all[0]!, replaces: true } : bitcoin;
}
