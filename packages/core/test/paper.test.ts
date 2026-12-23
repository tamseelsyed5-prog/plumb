import { describe, expect, it } from 'vitest';
import type { OrderRequest, PaperAccount } from '../src/index.ts';
import {
  accountEquity,
  cancelOrder,
  closePosition,
  createAccount,
  maxQuantity,
  onPrice,
  orderCost,
  PAPER_FEES,
  paperStats,
  setBrackets,
  settledBalance,
  submitOrder,
} from '../src/index.ts';

const T = PAPER_FEES.taker;
const book = (price: number) => ({ price, time: 1, levels: [[price, 1e9]] as [number, number][] });
const req = (r: Partial<OrderRequest> = {}): OrderRequest => ({
  base: 'BTC',
  side: 'buy',
  type: 'market',
  quantity: 1,
  leverage: 10,
  ...r,
});
function ok(r: ReturnType<typeof submitOrder>): PaperAccount {
  if (!r.ok) throw new Error(r.error);
  return r.account;
}
const px = (p: number) => () => p;

describe('market orders', () => {
  it('locks margin, charges the taker fee and conserves equity', () => {
    const a = ok(submitOrder(createAccount(1000), req(), book(100)));
    expect(a.positions[0]).toMatchObject({ side: 'long', quantity: 1, entry: 100, margin: 10, leverage: 10 });
    expect(a.balance).toBeCloseTo(1000 - 10 - 100 * T, 10);
    expect(accountEquity(a, px(100))).toBeCloseTo(1000 - 100 * T, 10);
    expect(accountEquity(a, px(110))).toBeCloseTo(1010 - 100 * T, 10);
  });

  it('averages the entry when adding and blends leverage', () => {
    let a = ok(submitOrder(createAccount(1000), req({ leverage: 10 }), book(100)));
    a = ok(submitOrder(a, req({ leverage: 5 }), book(200)));
    expect(a.positions[0]).toMatchObject({ quantity: 2, entry: 150, margin: 50 });
    expect(a.positions[0]!.leverage).toBeCloseTo(6, 10);
  });

  it('realizes profit on the closed part only', () => {
    let a = ok(submitOrder(createAccount(1000), req({ quantity: 2 }), book(100)));
    a = ok(submitOrder(a, req({ side: 'sell', quantity: 1 }), book(120)));
    expect(a.fills[0]!.realized).toBeCloseTo(20, 10);
    expect(a.positions[0]).toMatchObject({ quantity: 1, entry: 100, margin: 10 });
    expect(accountEquity(a, px(120))).toBeCloseTo(1000 + 40 - (200 + 120) * T, 8);
  });

  it('flips through zero into the other side', () => {
    let a = ok(submitOrder(createAccount(1000), req({ quantity: 1 }), book(100)));
    a = ok(submitOrder(a, req({ side: 'sell', quantity: 3, leverage: 20 }), book(110)));
    expect(a.positions).toHaveLength(1);
    expect(a.positions[0]).toMatchObject({ side: 'short', quantity: 2, entry: 110, margin: 11 });
    expect(accountEquity(a, px(110))).toBeCloseTo(1010 - (100 + 330) * T, 8);
  });

  it('sweeps the book for size', () => {
    const r = submitOrder(createAccount(1000), req({ quantity: 2 }), {
      price: 100,
      time: 1,
      levels: [
        [100, 1],
        [104, 1],
      ],
    });
    expect(ok(r).positions[0]!.entry).toBe(102);
  });
});

describe('validation', () => {
  const a = createAccount(100);
  const err = (r: Partial<OrderRequest>, acct = a) => {
    const x = submitOrder(acct, req(r), book(100));
    return x.ok ? null : x.error;
  };

  it('explains what to change', () => {
    expect(err({ quantity: 0 })).toMatch(/size/);
    expect(err({ quantity: Number.NaN })).toMatch(/size/);
    expect(err({ leverage: 0 })).toMatch(/Leverage/);
    expect(err({ type: 'limit' })).toMatch(/limit price/);
    expect(err({ quantity: 100 })).toMatch(/Not enough balance: this needs \$1005\.00 and \$100\.00/);
    expect(err({ takeProfit: 90 })).toMatch(/above/);
    expect(err({ side: 'sell', stopLoss: 90 })).toMatch(/above/);
    expect(err({ reduceOnly: true })).toMatch(/open position/);
    expect(err({ type: 'stop', price: 90 })).toMatch(/above the current price/);
  });

  it('leaves the account untouched on failure', () => {
    const before = structuredClone(a);
    err({ quantity: 100 });
    expect(a).toEqual(before);
  });

  it('counts margin freed by the position being closed', () => {
    const small = ok(submitOrder(createAccount(11), req(), book(100)));
    expect(small.balance).toBeLessThan(1);
    expect(orderCost(small, req({ side: 'sell' }), 100)).toBeLessThan(0);
    expect(submitOrder(small, req({ side: 'sell' }), book(100)).ok).toBe(true);
  });
});

describe('resting orders', () => {
  it('fills a limit at its own price once touched, as maker', () => {
    let a = ok(submitOrder(createAccount(1000), req({ type: 'limit', price: 95 }), book(100)));
    expect(a.orders).toHaveLength(1);
    expect(onPrice(a, 'BTC', 96, 2).fills).toEqual([]);
    const r = onPrice(a, 'BTC', 94, 3);
    a = r.account;
    expect(r.fills[0]).toMatchObject({ price: 95, reason: 'limit' });
    expect(r.fills[0]!.fee).toBeCloseTo(95 * PAPER_FEES.maker, 10);
    expect(a.orders).toEqual([]);
  });

  it('a marketable limit executes at once and never worse than its price', () => {
    const a = ok(
      submitOrder(createAccount(1000), req({ type: 'limit', price: 101 }), {
        price: 100,
        time: 1,
        levels: [
          [100, 0.5],
          [120, 5],
        ],
      }),
    );
    expect(a.positions[0]!.entry).toBe(101);
  });

  it('triggers on a wick between updates', () => {
    const a = ok(submitOrder(createAccount(1000), req({ type: 'stop', price: 110 }), book(100)));
    expect(onPrice(a, 'BTC', 105, 2, { low: 104, high: 111 }).fills).toHaveLength(1);
  });

  it('drops an order that is no longer affordable', () => {
    let a = ok(
      submitOrder(
        createAccount(100),
        req({ type: 'limit', price: 90, quantity: 10, leverage: 10 }),
        book(100),
      ),
    );
    a = ok(submitOrder(a, req({ quantity: 9 }), book(100)));
    const r = onPrice(a, 'BTC', 90.9, 2);
    expect(r.fills.every((f) => f.reason !== 'limit')).toBe(true);
    const s = onPrice(a, 'BTC', 90, 3);
    expect(s.account.orders).toEqual([]);
    expect(s.account.balance).toBeGreaterThanOrEqual(0);
  });

  it('can be canceled', () => {
    const a = ok(submitOrder(createAccount(1000), req({ type: 'limit', price: 95 }), book(100)));
    expect(cancelOrder(a, a.orders[0]!.id).orders).toEqual([]);
  });
});

describe('exits', () => {
  const open = (r: Partial<OrderRequest> = {}) => ok(submitOrder(createAccount(1000), req(r), book(100)));

  it('take profit and stop loss close the position', () => {
    const a = open({ takeProfit: 110, stopLoss: 95 });
    expect(onPrice(a, 'BTC', 111, 2).fills[0]).toMatchObject({
      reason: 'take-profit',
      price: 110,
      realized: 10,
    });
    expect(onPrice(a, 'BTC', 94, 2).fills[0]).toMatchObject({ reason: 'stop-loss', price: 95, realized: -5 });
  });

  it('assumes the unfavourable level came first when both were touched', () => {
    const a = open({ takeProfit: 110, stopLoss: 95 });
    expect(onPrice(a, 'BTC', 100, 2, { low: 94, high: 111 }).fills[0]!.reason).toBe('stop-loss');
  });

  it('liquidation loses the margin and nothing more', () => {
    const a = open({ quantity: 50 });
    const r = onPrice(a, 'BTC', 50, 2);
    expect(r.fills[0]!.reason).toBe('liquidation');
    expect(r.account.positions).toEqual([]);
    expect(r.account.balance).toBeGreaterThanOrEqual(a.balance - r.fills[0]!.fee);
    expect(r.account.balance).toBeLessThan(a.balance + 0.1 * 500);
  });

  it('shorts mirror longs', () => {
    const a = open({ side: 'sell', takeProfit: 90, stopLoss: 105 });
    expect(onPrice(a, 'BTC', 89, 2).fills[0]).toMatchObject({ reason: 'take-profit', realized: 10 });
    expect(onPrice(a, 'BTC', 106, 2).fills[0]).toMatchObject({ reason: 'stop-loss', realized: -5 });
  });

  it('ignores prices of other assets', () => {
    const a = open({ stopLoss: 95 });
    expect(onPrice(a, 'ETH', 1, 2)).toEqual({ account: a, fills: [] });
  });

  it('closes part of a position and edits its brackets', () => {
    let a = setBrackets(open({ quantity: 2 }), 'BTC', { takeProfit: 120, stopLoss: null });
    expect(a.positions[0]!.takeProfit).toBe(120);
    const r = closePosition(a, 'BTC', book(110), 0.5);
    a = ok(r);
    expect(a.positions[0]!.quantity).toBe(1);
    expect(closePosition(a, 'ETH', book(1)).ok).toBe(false);
  });
});

describe('maxQuantity', () => {
  it('spends exactly the balance', () => {
    const a = createAccount(1000);
    const q = maxQuantity(a, { base: 'BTC', side: 'buy', leverage: 10 }, 100);
    expect(orderCost(a, { base: 'BTC', side: 'buy', quantity: q, leverage: 10 }, 100)).toBeCloseTo(1000, 8);
    expect(submitOrder(a, req({ quantity: q }), book(100)).ok).toBe(true);
    expect(submitOrder(a, req({ quantity: q * 1.001 }), book(100)).ok).toBe(false);
  });

  it('counts what closing the opposite position frees up', () => {
    const a = ok(submitOrder(createAccount(1000), req({ quantity: 5 }), book(100)));
    const sell = { base: 'BTC', side: 'sell', leverage: 10 } as const;
    const q = maxQuantity(a, sell, 120);
    expect(q).toBeGreaterThan(5);
    expect(orderCost(a, { ...sell, quantity: q }, 120)).toBeCloseTo(a.balance, 6);
    expect(maxQuantity(a, { ...sell, reduceOnly: true }, 120)).toBe(5);
    expect(maxQuantity(a, { ...sell, side: 'buy', reduceOnly: true }, 120)).toBe(0);
  });

  it('refuses an order that slippage makes unaffordable', () => {
    const a = createAccount(1000);
    const q = maxQuantity(a, { base: 'BTC', side: 'buy', leverage: 10 }, 100);
    const thin = {
      price: 100,
      time: 1,
      levels: [
        [100, q / 2],
        [110, q],
      ] as [number, number][],
    };
    const r = submitOrder(a, req({ quantity: q }), thin);
    expect(r.ok ? null : r.error).toMatch(/Not enough balance/);
  });
});

it('equity is conserved over a long random session', () => {
  let a = createAccount(10_000);
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let price = 100;
  for (let i = 0; i < 3000; i++) {
    price *= 1 + (rnd() - 0.5) * 0.02;
    const stepped = onPrice(a, 'BTC', price, i);
    a = stepped.account;
    if (rnd() < 0.2) {
      const r = submitOrder(
        a,
        req({
          side: rnd() < 0.5 ? 'buy' : 'sell',
          quantity: rnd() * 20,
          leverage: 1 + Math.floor(rnd() * 50),
        }),
        { price, time: i, levels: [[price, 1e9]] },
      );
      if (r.ok) a = r.account;
    }
    expect(a.balance).toBeGreaterThanOrEqual(-1e-6);
    expect(a.positions.length).toBeLessThanOrEqual(1);
    expect(Number.isFinite(accountEquity(a, px(price)))).toBe(true);
  }
  expect(a.fills.length).toBeGreaterThan(100);
  expect(paperStats(a).trades).toBeGreaterThan(0);
});

it('settledBalance steps through the trades and ends at the cash the account holds', () => {
  let a = ok(submitOrder(createAccount(10_000), req(), { price: 1_000, time: 1 }));
  a = ok(closePosition(a, 'BTC', { price: 1_100, time: 2 }));
  const steps = settledBalance(a);
  expect(steps.map((s) => s.time)).toEqual([0, 1, 2]);
  expect(steps[1]!.value).toBeLessThan(10_000);
  expect(steps[0]!.value).toBeCloseTo(10_000, 6);
  expect(steps.at(-1)!.value).toBe(a.balance);
  expect(settledBalance(createAccount())).toEqual([]);
});

it('a position closed far beyond its margin reports the loss that was really taken', () => {
  const opened = ok(submitOrder(createAccount(1_000), req(), { price: 1_000, time: 1 }));
  const closed = closePosition(opened, 'BTC', { price: 500, time: 2 });
  const after = ok(closed);
  expect(after.fills[0]!.realized).toBeCloseTo(-opened.positions[0]!.margin, 9);
  expect(paperStats(after).netPnl).toBeCloseTo(after.balance - 1_000, 9);
});
