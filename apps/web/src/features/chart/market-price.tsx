import { formatPrice, type Instrument } from '@plumb/core';
import { useEffect, useRef } from 'react';
import { ticks } from '../../lib/ticks.ts';
import { markMove } from '../../ui/figure.tsx';
import { lastPrice, watchLastPrice } from './engine/last.ts';

/**
 * The price of exactly the market on the chart, so it always agrees with the last candle beside it. Until there are
 * candles, the asset's own price stands in.
 */
export function MarketPrice({ market }: { market: Instrument }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { key, base, tickSize: tick } = market;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let shown = lastPrice(key);
    const write = (price: number | undefined) => {
      el.textContent = formatPrice(price, { tick });
    };
    write(shown ?? ticks.get(base)?.price);
    const offAsset = ticks.watch(base, (t) => {
      if (shown === undefined) write(t.price);
    });
    const offMarket = watchLastPrice(key, (price) => {
      write(price);
      if (shown !== undefined && shown !== price) markMove(el, price > shown);
      shown = price;
    });
    return () => {
      offAsset();
      offMarket();
    };
  }, [key, base, tick]);
  return <span ref={ref} className="tick" translate="no" />;
}
