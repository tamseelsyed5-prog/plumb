import { registerWidgetAction, type WidgetContext } from '@luxalgo/vela/plugin';
import { pickPrice, useActive } from '../state.ts';
import { instrumentOf } from './markets.ts';

/** The price under a right click, on the market's own price grid. */
function pointed(ctx: WidgetContext) {
  const market = instrumentOf(ctx.symbol);
  const p = ctx.pointer;
  if (!market || !p || p.price === null || !(p.price > 0) || p.paneKind === 'study') return null;
  return {
    base: market.base,
    price: Number((Math.round(p.price / market.tickSize) * market.tickSize).toPrecision(12)),
  };
}

for (const target of ['context:body', 'context:price-axis'] as const) {
  registerWidgetAction({
    id: `plumb.alert.${target}`,
    target,
    label: 'Set an alert at this price',
    order: -100,
    when: (ctx) => pointed(ctx) !== null,
    run: (ctx) => useActive.setState({ alertAt: pointed(ctx) }),
  });
  registerWidgetAction({
    id: `plumb.price.${target}`,
    target,
    label: 'Use this price in the order ticket',
    order: -99,
    when: (ctx) => pointed(ctx) !== null,
    run(ctx) {
      const at = pointed(ctx);
      if (at) pickPrice(at.price);
    },
  });
}
