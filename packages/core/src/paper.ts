import { liquidationPrice } from './liquidations.ts';
import { sweepPrice } from './orderbook.ts';
import type { Level, PositionSide, Side } from './types.ts';

/**
 * Paper-trading engine: isolated-margin perpetual positions, one net position per asset. Pure functions over a
 * plain JSON state, so the same code runs in the browser and in tests, and the account can be synced as a document.
 */

export interface PaperPosition {
  base: string;
  side: PositionSide;
  quantity: number;
  entry: number;
  leverage: number;
  margin: number;
  liquidation: number;
  takeProfit: number | null;
  stopLoss: number | null;
  openedAt: number;
}

export interface PaperOrder {
  id: string;
  base: string;
  side: Side;
  type: 'limit' | 'stop';
  quantity: number;
  price: number;
  leverage: number;
  reduceOnly: boolean;
  takeProfit: number | null;
  stopLoss: number | null;
  createdAt: number;
}

export interface PaperFill {
  id: string;
  time: number;
  base: string;
  side: Side;
  quantity: number;
  price: number;
  fee: number;
  /** Realized profit on the closed part, before this fill's fee. Zero for opening fills. */
  realized: number;
  reason: 'market' | 'limit' | 'stop' | 'take-profit' | 'stop-loss' | 'liquidation' | 'close';
}

export interface PaperAccount {
  startingBalance: number;
  /** Cash not locked as margin. */
  balance: number;
  positions: PaperPosition[];
  orders: PaperOrder[];
  fills: PaperFill[];
  seq: number;
}

export const PAPER_FEES = { taker: 0.0005, maker: 0.0002 } as const;
export const MAINTENANCE_MARGIN = 0.005;
export const MAX_LEVERAGE = 100;
const MAX_FILLS = 500;
/** Adverse price move assumed for market orders when no order book is available. */
const FALLBACK_SLIPPAGE = 0.0003;

export const createAccount = (balance = 10_000): PaperAccount => ({
  startingBalance: balance,
  balance,
  positions: [],
  orders: [],
  fills: [],
  seq: 1,
});

export interface OrderRequest {
  base: string;
  side: Side;
  type: 'market' | 'limit' | 'stop';
  quantity: number;
  /** Limit or trigger price. Ignored for market orders. */
  price?: number;
  leverage: number;
  reduceOnly?: boolean;
  takeProfit?: number | null;
  stopLoss?: number | null;
}

export type PaperResult =
  { ok: true; account: PaperAccount; fills: PaperFill[] } | { ok: false; error: string };

export const unrealizedPnl = (p: PaperPosition, price: number): number =>
  (p.side === 'long' ? price - p.entry : p.entry - price) * p.quantity;

export function accountEquity(a: PaperAccount, price: (base: string) => number | null | undefined): number {
  let e = a.balance;
  for (const p of a.positions) {
    const px = price(p.base);
    e += p.margin + (px ? unrealizedPnl(p, px) : 0);
  }
  return e;
}

const sideOf = (s: Side): PositionSide => (s === 'buy' ? 'long' : 'short');

/** Executes a fill against the account. Throws only on programmer error; affordability is checked first. */
function fill(
  a: PaperAccount,
  o: {
    base: string;
    side: Side;
    quantity: number;
    leverage: number;
    takeProfit: number | null;
    stopLoss: number | null;
  },
  price: number,
  time: number,
  feeRate: number,
  reason: PaperFill['reason'],
): { account: PaperAccount; fill: PaperFill } {
  const existing = a.positions.find((p) => p.base === o.base);
  const dir = sideOf(o.side);
  const fee = o.quantity * price * feeRate;
  let balance = a.balance - fee;
  let realized = 0;
  let next: PaperPosition | null;

  if (!existing || existing.side === dir) {
    const addMargin = (o.quantity * price) / o.leverage;
    balance -= addMargin;
    const quantity = (existing?.quantity ?? 0) + o.quantity;
    const entry = ((existing?.quantity ?? 0) * (existing?.entry ?? 0) + o.quantity * price) / quantity;
    const margin = (existing?.margin ?? 0) + addMargin;
    // Adding at a different leverage blends into one effective leverage for the net position.
    const leverage = (quantity * entry) / margin;
    next = {
      base: o.base,
      side: dir,
      quantity,
      entry,
      margin,
      leverage,
      liquidation: liquidationPrice(entry, leverage, dir, MAINTENANCE_MARGIN),
      takeProfit: o.takeProfit ?? existing?.takeProfit ?? null,
      stopLoss: o.stopLoss ?? existing?.stopLoss ?? null,
      openedAt: existing?.openedAt ?? time,
    };
  } else {
    const closing = Math.min(o.quantity, existing.quantity);
    const share = closing / existing.quantity;
    const posted = existing.margin * share;
    // Isolated margin: a position can never lose more than what was posted for it.
    realized = Math.max(-posted, unrealizedPnl({ ...existing, quantity: closing }, price));
    balance += posted + realized;
    const left = existing.quantity - closing;
    const flipped = o.quantity - closing;
    if (left > existing.quantity * 1e-9)
      next = { ...existing, quantity: left, margin: existing.margin * (1 - share) };
    else if (flipped > o.quantity * 1e-9) {
      const margin = (flipped * price) / o.leverage;
      balance -= margin;
      next = {
        base: o.base,
        side: dir,
        quantity: flipped,
        entry: price,
        margin,
        leverage: o.leverage,
        liquidation: liquidationPrice(price, o.leverage, dir, MAINTENANCE_MARGIN),
        takeProfit: o.takeProfit,
        stopLoss: o.stopLoss,
        openedAt: time,
      };
    } else next = null;
  }

  const f: PaperFill = {
    id: `f${a.seq}`,
    time,
    base: o.base,
    side: o.side,
    quantity: o.quantity,
    price,
    fee,
    realized,
    reason,
  };
  const positions = a.positions.filter((p) => p.base !== o.base);
  if (next) positions.push(next);
  return {
    account: { ...a, balance, positions, fills: [f, ...a.fills].slice(0, MAX_FILLS), seq: a.seq + 1 },
    fill: f,
  };
}

/** Cash the order needs beyond what closing an opposite position frees up. */
export function orderCost(
  a: PaperAccount,
  req: Pick<OrderRequest, 'base' | 'side' | 'quantity' | 'leverage'>,
  price: number,
): number {
  const opposite = a.positions.find((p) => p.base === req.base && p.side !== sideOf(req.side));
  const opening = Math.max(0, req.quantity - (opposite?.quantity ?? 0));
  const freed = opposite
    ? Math.max(
        0,
        (opposite.margin + unrealizedPnl(opposite, price)) * Math.min(1, req.quantity / opposite.quantity),
      )
    : 0;
  return (opening * price) / req.leverage + req.quantity * price * PAPER_FEES.taker - freed;
}

/** The largest size the account can pay for at `price`, counting what closing an opposite position frees up. */
export function maxQuantity(
  a: PaperAccount,
  req: Pick<OrderRequest, 'base' | 'side' | 'leverage' | 'reduceOnly'>,
  price: number,
): number {
  const opposite = a.positions.find((p) => p.base === req.base && p.side !== sideOf(req.side));
  const held = opposite?.quantity ?? 0;
  if (req.reduceOnly) return held;
  const freed = opposite ? Math.max(0, opposite.margin + unrealizedPnl(opposite, price)) : 0;
  const perUnit = price * (1 / req.leverage + PAPER_FEES.taker);
  return Math.max(held, (a.balance + freed + (held * price) / req.leverage) / perUnit);
}

export interface MarketContext {
  price: number;
  time: number;
  /** Levels the order would take from: asks for a buy, bids for a sell. */
  levels?: readonly Level[];
}

export function submitOrder(a: PaperAccount, req: OrderRequest, ctx: MarketContext): PaperResult {
  const fail = (error: string): PaperResult => ({ ok: false, error });
  if (!(req.quantity > 0)) return fail('Enter a size above zero.');
  if (!(req.leverage >= 1 && req.leverage <= MAX_LEVERAGE))
    return fail(`Leverage must be between 1× and ${MAX_LEVERAGE}×.`);
  if (!(ctx.price > 0)) return fail('There is no price for this market yet.');
  const isMarket = req.type === 'market';
  if (!isMarket && !(req.price && req.price > 0))
    return fail(req.type === 'limit' ? 'Enter a limit price.' : 'Enter a trigger price.');

  const existing = a.positions.find((p) => p.base === req.base);
  let quantity = req.quantity;
  if (req.reduceOnly) {
    if (!existing || existing.side === sideOf(req.side))
      return fail('Reduce-only needs an open position on the other side.');
    quantity = Math.min(quantity, existing.quantity);
  }

  const ref = isMarket ? ctx.price : req.price!;
  const long = req.side === 'buy';
  const tp = req.takeProfit ?? null;
  const sl = req.stopLoss ?? null;
  if (tp !== null && (long ? tp <= ref : tp >= ref))
    return fail(`Take profit must be ${long ? 'above' : 'below'} the entry price.`);
  if (sl !== null && (long ? sl >= ref : sl <= ref))
    return fail(`Stop loss must be ${long ? 'below' : 'above'} the entry price.`);

  // A limit that already crosses the market fills immediately, as it would on an exchange.
  const crosses = req.type === 'limit' && (long ? req.price! >= ctx.price : req.price! <= ctx.price);
  let at = ref;
  if (isMarket || crosses) {
    const swept = ctx.levels?.length ? sweepPrice(ctx.levels, quantity) : null;
    at = swept ?? ctx.price * (1 + (long ? 1 : -1) * FALLBACK_SLIPPAGE);
    if (crosses) at = long ? Math.min(at, req.price!) : Math.max(at, req.price!);
  }

  // Checked at the price the order really gets, so slippage can never push the balance below zero.
  const cost = orderCost(a, { ...req, quantity }, at);
  if (cost > a.balance + 1e-9)
    return fail(
      `Not enough balance: this needs $${cost.toFixed(2)} and $${a.balance.toFixed(2)} is available.`,
    );

  const base = {
    base: req.base,
    side: req.side,
    quantity,
    leverage: req.leverage,
    takeProfit: tp,
    stopLoss: sl,
  };
  if (isMarket || crosses) {
    const r = fill(a, base, at, ctx.time, PAPER_FEES.taker, isMarket ? 'market' : 'limit');
    return { ok: true, account: r.account, fills: [r.fill] };
  }
  if (req.type === 'stop' && (long ? req.price! <= ctx.price : req.price! >= ctx.price)) {
    return fail(`A ${long ? 'buy' : 'sell'} stop must be ${long ? 'above' : 'below'} the current price.`);
  }
  const order: PaperOrder = {
    ...base,
    id: `o${a.seq}`,
    type: req.type as 'limit' | 'stop',
    price: req.price!,
    reduceOnly: req.reduceOnly ?? false,
    createdAt: ctx.time,
  };
  return { ok: true, account: { ...a, orders: [...a.orders, order], seq: a.seq + 1 }, fills: [] };
}

export function closePosition(a: PaperAccount, base: string, ctx: MarketContext, share = 1): PaperResult {
  const p = a.positions.find((x) => x.base === base);
  if (!p) return { ok: false, error: 'That position is already closed.' };
  const side: Side = p.side === 'long' ? 'sell' : 'buy';
  const quantity = p.quantity * share;
  const price =
    (ctx.levels?.length ? sweepPrice(ctx.levels, quantity) : null) ??
    ctx.price * (side === 'buy' ? 1 + FALLBACK_SLIPPAGE : 1 - FALLBACK_SLIPPAGE);
  const r = fill(
    a,
    { base, side, quantity, leverage: p.leverage, takeProfit: null, stopLoss: null },
    price,
    ctx.time,
    PAPER_FEES.taker,
    'close',
  );
  return { ok: true, account: r.account, fills: [r.fill] };
}

export const cancelOrder = (a: PaperAccount, id: string): PaperAccount => ({
  ...a,
  orders: a.orders.filter((o) => o.id !== id),
});

export function setBrackets(
  a: PaperAccount,
  base: string,
  brackets: { takeProfit: number | null; stopLoss: number | null },
): PaperAccount {
  return { ...a, positions: a.positions.map((p) => (p.base === base ? { ...p, ...brackets } : p)) };
}

/**
 * Advances the account for a new price. `range` lets a caller pass the low/high since the last update so a
 * trigger touched between two updates still fires.
 */
export function onPrice(
  a: PaperAccount,
  base: string,
  price: number,
  time: number,
  range: { low: number; high: number } = { low: price, high: price },
): { account: PaperAccount; fills: PaperFill[] } {
  const low = Math.min(range.low, price);
  const high = Math.max(range.high, price);
  let account = a;
  const fills: PaperFill[] = [];

  const p = account.positions.find((x) => x.base === base);
  if (p) {
    const long = p.side === 'long';
    const side: Side = long ? 'sell' : 'buy';
    const hit = (level: number | null, below: boolean) =>
      level !== null && (below ? low <= level : high >= level);
    // Worst case first: if several levels were crossed in one update, assume the unfavourable one came first.
    const exit = hit(p.liquidation, long)
      ? { price: p.liquidation, reason: 'liquidation' as const }
      : hit(p.stopLoss, long)
        ? { price: p.stopLoss!, reason: 'stop-loss' as const }
        : hit(p.takeProfit, !long)
          ? { price: p.takeProfit!, reason: 'take-profit' as const }
          : null;
    if (exit) {
      const rate = exit.reason === 'take-profit' ? PAPER_FEES.maker : PAPER_FEES.taker;
      const r = fill(
        account,
        { base, side, quantity: p.quantity, leverage: p.leverage, takeProfit: null, stopLoss: null },
        exit.price,
        time,
        rate,
        exit.reason,
      );
      account = { ...r.account, balance: Math.max(0, r.account.balance) };
      fills.push(r.fill);
    }
  }

  for (const o of account.orders.filter((x) => x.base === base)) {
    const buy = o.side === 'buy';
    const triggered =
      o.type === 'limit' ? (buy ? low <= o.price : high >= o.price) : buy ? high >= o.price : low <= o.price;
    if (!triggered) continue;
    account = cancelOrder(account, o.id);
    const pos = account.positions.find((x) => x.base === base);
    let quantity = o.quantity;
    if (o.reduceOnly) {
      if (!pos || pos.side === sideOf(o.side)) continue;
      quantity = Math.min(quantity, pos.quantity);
    }
    // Cash may have been spent since the order was placed; an unaffordable order is dropped, not half-filled.
    if (orderCost(account, { ...o, quantity }, o.price) > account.balance + 1e-9) continue;
    const r = fill(
      account,
      { ...o, quantity },
      o.price,
      time,
      o.type === 'limit' ? PAPER_FEES.maker : PAPER_FEES.taker,
      o.type,
    );
    account = r.account;
    fills.push(r.fill);
  }
  return { account, fills };
}

/** The account after each trade, without open profit. Oldest first, starting just before the first known trade. */
export function settledBalance(a: PaperAccount): { time: number; value: number }[] {
  let value = a.balance + a.positions.reduce((s, p) => s + p.margin, 0);
  const out: { time: number; value: number }[] = [];
  // Trades are listed newest first, so this walks back from what the account holds now.
  for (const f of a.fills) {
    out.push({ time: f.time, value });
    value -= f.realized - f.fee;
  }
  if (a.fills.length) out.push({ time: a.fills.at(-1)!.time - 1, value });
  return out.reverse();
}

export interface PaperStats {
  trades: number;
  wins: number;
  winRate: number;
  netPnl: number;
  fees: number;
  best: number;
  worst: number;
}

export function paperStats(a: PaperAccount): PaperStats {
  const closed = a.fills.filter((f) => f.realized !== 0);
  const net = closed.map((f) => f.realized - f.fee);
  const wins = net.filter((x) => x > 0).length;
  return {
    trades: closed.length,
    wins,
    winRate: closed.length ? wins / closed.length : 0,
    netPnl: a.fills.reduce((s, f) => s + f.realized - f.fee, 0),
    fees: a.fills.reduce((s, f) => s + f.fee, 0),
    best: net.length ? Math.max(...net) : 0,
    worst: net.length ? Math.min(...net) : 0,
  };
}
