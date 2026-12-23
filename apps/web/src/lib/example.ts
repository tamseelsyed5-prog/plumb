import {
  type AlertRule,
  closePosition,
  createAccount,
  DAY,
  describeAlert,
  formatMetric,
  HOUR,
  type OrderRequest,
  type PaperAccount,
  type PaperResult,
  type Side,
  setBrackets,
  submitOrder,
  type Transaction,
} from '@plumb/core';
import { SimMarket } from '@plumb/feeds/sim';
import { useFirings } from './alerts.ts';
import { everyDoc, FAVORITES, putDoc } from './library.ts';

const market = new SimMarket();
/** The simulated price at any time, so that everything below happened at the prices the charts show. */
const price = (base: string, time: number): number => Number(market.asset(base)!.price(time).toPrecision(6));
const amount = (dollars: number, at: number): number => Number((dollars / at).toPrecision(3));

/** More than a year of saving, with one sale and one reward. */
function transactions(now: number): Transaction[] {
  const at = (days: number, base: string, type: Transaction['type'], quantity: number, note?: string) => {
    const time = now - days * DAY;
    const paid = price(base, time);
    const fee = type === 'transfer-in' ? 0 : Math.round(quantity * paid * 0.1) / 100;
    return { id: `example-${base}-${days}`, base, type, quantity, price: paid, fee, time, note };
  };
  const buy = (days: number, base: string, dollars: number, note?: string) =>
    at(days, base, 'buy', amount(dollars, price(base, now - days * DAY)), note);
  const sol = buy(310, 'SOL', 1_600);
  return [
    ...[410, 350, 290, 230, 170, 110, 50].map((days) => buy(days, 'BTC', 600, 'Savings plan')),
    buy(395, 'ETH', 1_800),
    sol,
    buy(205, 'HYPE', 900),
    buy(140, 'LINK', 700),
    at(95, 'SOL', 'sell', Number((sol.quantity / 2).toPrecision(3))),
    at(40, 'ETH', 'transfer-in', 0.03, 'Staking reward'),
    buy(18, 'BTC', 700),
  ].sort((a, b) => a.time - b.time);
}

/** Some days of practice: a few trades closed, two positions open, one order waiting. */
function practice(now: number): PaperAccount {
  let account = createAccount();
  const keep = (r: PaperResult) => {
    if (r.ok) account = r.account;
  };
  const then = (base: string, hours: number) => ({
    price: price(base, now - hours * HOUR),
    time: now - hours * HOUR,
  });
  const trade = (
    hours: number,
    base: string,
    side: Side,
    dollars: number,
    more: Partial<OrderRequest> = {},
  ) => {
    const at = then(base, hours);
    const quantity = amount(dollars, at.price);
    keep(submitOrder(account, { base, side, type: 'market', quantity, leverage: 3, ...more }, at));
  };
  for (const [opened, closed, base, side, dollars] of [
    [130, 104, 'SOL', 'buy', 2_500],
    [96, 71, 'ETH', 'sell', 3_000],
    [64, 49, 'LINK', 'buy', 1_500],
    [40, 28, 'XRP', 'sell', 2_000],
  ] as const) {
    trade(opened, base, side, dollars);
    keep(closePosition(account, base, then(base, closed)));
  }
  trade(22, 'BTC', 'buy', 4_000);
  trade(9, 'ETH', 'sell', 2_500);
  trade(3, 'SOL', 'buy', 1_500, { type: 'limit', price: Number((price('SOL', now) * 0.94).toPrecision(3)) });
  const near = (share: number) => Math.round((price('BTC', now) * share) / 100) * 100;
  return setBrackets(account, 'BTC', { takeProfit: near(1.06), stopLoss: near(0.95) });
}

function alerts(now: number): { rules: AlertRule[]; fired: AlertRule; at: number } {
  const rule = (id: string, base: string, more: Partial<AlertRule>): AlertRule => ({
    id: `example-${id}`,
    base,
    metric: 'price',
    condition: 'crosses-above',
    value: 0,
    repeat: 'once',
    cooldownMs: 4 * HOUR,
    enabled: true,
    createdAt: now - 2 * DAY,
    expiresAt: null,
    updatedAt: now - 2 * DAY,
    ...more,
  });
  const at = now - 5 * HOUR;
  const fired = rule('fired', 'XRP', {
    condition: 'below',
    value: Number((price('XRP', at) * 1.004).toPrecision(3)),
    enabled: false,
  });
  return {
    rules: [
      rule('price', 'BTC', {
        value: Math.round((price('BTC', now) * 1.08) / 500) * 500,
        note: 'Out of the range',
      }),
      rule('funding', 'ETH', { metric: 'funding8h', condition: 'above', value: 0.0005, repeat: 'every' }),
      rule('rsi', 'SOL', { metric: 'rsi4h', condition: 'crosses-below', value: 30, repeat: 'every' }),
      fired,
    ],
    fired,
    at,
  };
}

/** What the demo starts with, so that no section opens empty. Someone who comes back finds their own version. */
export function fillDemo(now = Date.now()): void {
  if (everyDoc().length) return;
  putDoc('watchlist', FAVORITES, { name: 'Watchlist', bases: ['BTC', 'ETH', 'SOL', 'HYPE', 'LINK', 'XRP'] });
  putDoc('portfolio', 'example', { name: 'Example portfolio', transactions: transactions(now) });
  putDoc('paper', 'demo', practice(now));
  const { rules, fired, at } = alerts(now);
  for (const r of rules) putDoc('alert', r.id, r);
  const value = formatMetric(fired.metric, price(fired.base, at));
  useFirings.setState({
    // Otherwise it would be announced as something that happened in the meantime.
    seenAt: now,
    items: [
      {
        id: `${fired.id}-${at}`,
        ruleId: fired.id,
        base: fired.base,
        time: at,
        mode: 'demo',
        text: `${describeAlert(fired)}. Now ${value}`,
      },
    ],
  });
}
