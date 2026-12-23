import type { BrowserContext } from '@playwright/test';
import {
  type AlertRule,
  createAccount,
  DAY,
  type Doc,
  type DocData,
  type DocKind,
  HOUR,
  type OrderRequest,
  type PaperAccount,
  submitOrder,
  type Transaction,
} from '@plumb/core';
import { SimMarket } from '@plumb/feeds/sim';

const market = new SimMarket();
const price = (base: string, t = Date.now()) => market.asset(base)!.price(t);

const doc = <K extends DocKind>(kind: K, id: string, data: DocData[K]): Doc<K> => ({
  kind,
  id,
  data,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  version: 0,
  dirty: true,
});

function transactions(now: number): Transaction[] {
  const at = (days: number, base: string, type: Transaction['type'], quantity: number, more = {}) => {
    const time = now - days * DAY;
    return { id: `t${days}`, base, type, quantity, price: price(base, time), fee: 4.5, time, ...more };
  };
  return [
    at(200, 'BTC', 'buy', 0.2, { note: 'Monthly savings' }),
    at(150, 'ETH', 'buy', 3),
    at(90, 'SOL', 'buy', 40),
    at(30, 'SOL', 'sell', 15),
    at(10, 'DOGE', 'transfer-in', 2_000),
  ];
}

/** Two positions, one of them with exits, a waiting order and a few finished trades. */
function practice(now: number): PaperAccount {
  let account = createAccount();
  const trade = (base: string, side: 'buy' | 'sell', dollars: number, more: Partial<OrderRequest> = {}) => {
    const at = price(base);
    const answer = submitOrder(
      account,
      { base, side, type: 'market', quantity: dollars / at, leverage: 5, ...more },
      { price: at, time: now },
    );
    if (!answer.ok) throw new Error(answer.error);
    account = answer.account;
  };
  trade('BTC', 'buy', 4_000, { takeProfit: price('BTC') * 1.2, stopLoss: price('BTC') * 0.85 });
  trade('ETH', 'sell', 2_000);
  trade('SOL', 'buy', 1_000);
  trade('SOL', 'sell', 1_000);
  trade('BTC', 'buy', 1_000, { type: 'limit', price: price('BTC') * 0.8 });
  return account;
}

const alert = (id: string, base: string, more: Partial<AlertRule>): AlertRule => ({
  id,
  base,
  metric: 'price',
  condition: 'above',
  value: price(base) * 3,
  repeat: 'once',
  cooldownMs: HOUR,
  enabled: true,
  createdAt: Date.now(),
  expiresAt: null,
  updatedAt: Date.now(),
  ...more,
});

/** Opens the app the way it looks after some use, with something in every list. */
export async function livedIn(context: BrowserContext): Promise<void> {
  const now = Date.now();
  const docs = [
    doc('watchlist', 'main', { name: 'Watchlist', bases: ['BTC', 'ETH', 'SOL'] }),
    doc('portfolio', 'main', { name: 'My portfolio', transactions: transactions(now) }),
    doc('paper', 'demo', practice(now)),
    doc('alert', 'a1', alert('a1', 'BTC', { note: 'Time to look again' })),
    doc(
      'alert',
      'a2',
      alert('a2', 'ETH', { metric: 'funding8h', value: 0.01, repeat: 'every', enabled: false }),
    ),
  ];
  const kinds: Record<string, Record<string, unknown>> = {};
  for (const d of docs) (kinds[d.kind] ??= {})[d.id] = d;
  const stored = {
    'plumb.library': { state: { docs: kinds, cursor: 0, owner: null }, version: 1 },
    'plumb.firings': {
      state: {
        items: [
          {
            id: 'f1',
            ruleId: 'a3',
            base: 'SOL',
            time: now - HOUR,
            mode: 'demo',
            text: 'SOL price is above $100.00. Now $100.40',
          },
        ],
        seenAt: 0,
        heardAt: 0,
      },
      version: 1,
    },
  };
  await context.addInitScript((entries) => {
    for (const [k, v] of Object.entries(entries))
      if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(v));
  }, stored);
}
