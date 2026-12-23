import { ema, priorExtremes, rsi } from './indicators.ts';
import type { Bar, PositionSide } from './types.ts';

/**
 * Bar-close strategy tester. A signal computed on a bar's close is filled at the next bar's open, so results
 * never depend on information that was not available when the decision was made.
 */

export interface StrategyParam {
  key: string;
  label: string;
  default: number;
  min: number;
  max: number;
  step: number;
}

export interface Strategy {
  id: string;
  name: string;
  description: string;
  params: StrategyParam[];
  /** Target exposure after each bar's close: 1 long, 0 flat, −1 short. NaN keeps the previous target. */
  target(bars: readonly Bar[], p: Record<string, number>): number[];
}

export const STRATEGIES: readonly Strategy[] = [
  {
    id: 'ema-cross',
    name: 'EMA crossover',
    description: 'Long while the fast average is above the slow one, short while it is below.',
    params: [
      { key: 'fast', label: 'Fast length', default: 21, min: 2, max: 100, step: 1 },
      { key: 'slow', label: 'Slow length', default: 55, min: 5, max: 300, step: 1 },
    ],
    target(bars, p) {
      const closes = bars.map((b) => b.close);
      const f = ema(closes, p.fast!);
      const s = ema(closes, p.slow!);
      return closes.map((_, i) =>
        Number.isNaN(f[i]!) || Number.isNaN(s[i]!) ? 0 : Math.sign(f[i]! - s[i]!),
      );
    },
  },
  {
    id: 'rsi-reversion',
    name: 'RSI reversion',
    description: 'Buys when RSI leaves oversold and sells when it leaves overbought. Exits at the midline.',
    params: [
      { key: 'length', label: 'RSI length', default: 14, min: 2, max: 50, step: 1 },
      { key: 'low', label: 'Oversold', default: 30, min: 5, max: 45, step: 1 },
      { key: 'high', label: 'Overbought', default: 70, min: 55, max: 95, step: 1 },
    ],
    target(bars, p) {
      const r = rsi(
        bars.map((b) => b.close),
        p.length!,
      );
      let pos = 0;
      return r.map((v, i) => {
        const prev = r[i - 1];
        if (prev === undefined || Number.isNaN(prev) || Number.isNaN(v)) return 0;
        if (prev < p.low! && v >= p.low!) pos = 1;
        else if (prev > p.high! && v <= p.high!) pos = -1;
        else if ((pos === 1 && v >= 50) || (pos === -1 && v <= 50)) pos = 0;
        return pos;
      });
    },
  },
  {
    id: 'breakout',
    name: 'Channel breakout',
    description: 'Enters when price closes beyond the prior range and exits on a break of a shorter one.',
    params: [
      { key: 'entry', label: 'Entry range', default: 40, min: 5, max: 200, step: 1 },
      { key: 'exit', label: 'Exit range', default: 20, min: 2, max: 100, step: 1 },
    ],
    target(bars, p) {
      const e = priorExtremes(bars, p.entry!);
      const x = priorExtremes(bars, p.exit!);
      let pos = 0;
      return bars.map((b, i) => {
        if (Number.isNaN(e.high[i]!)) return 0;
        if (b.close > e.high[i]!) pos = 1;
        else if (b.close < e.low[i]!) pos = -1;
        else if ((pos === 1 && b.close < x.low[i]!) || (pos === -1 && b.close > x.high[i]!)) pos = 0;
        return pos;
      });
    },
  },
];

export interface BacktestOptions {
  capital?: number;
  /** Per side, as a fraction of notional. */
  fee?: number;
  slippage?: number;
  direction?: 'both' | 'long';
}

export interface BacktestTrade {
  side: PositionSide;
  entryTime: number;
  exitTime: number;
  entry: number;
  exit: number;
  /** Net of costs, as a fraction of equity at entry. */
  return: number;
  pnl: number;
  bars: number;
}

export interface BacktestResult {
  equity: { time: number; value: number; hold: number }[];
  trades: BacktestTrade[];
  netReturn: number;
  holdReturn: number;
  maxDrawdown: number;
  winRate: number;
  profitFactor: number;
  sharpe: number;
  /** Share of bars with an open position. */
  exposure: number;
}

export function backtest(
  bars: readonly Bar[],
  strategy: Strategy,
  params: Record<string, number>,
  barsPerYear: number,
  opts: BacktestOptions = {},
): BacktestResult | null {
  if (bars.length < 3) return null;
  const capital = opts.capital ?? 10_000;
  const cost = (opts.fee ?? 0.0005) + (opts.slippage ?? 0.0002);
  const target = strategy.target(bars, params);

  let cash = capital;
  let pos: {
    side: PositionSide;
    qty: number;
    entry: number;
    time: number;
    index: number;
    equity: number;
  } | null = null;
  const trades: BacktestTrade[] = [];
  const equity: BacktestResult['equity'] = [];
  let exposed = 0;

  const close = (price: number, time: number, index: number) => {
    if (!pos) return;
    const fill = price * (pos.side === 'long' ? 1 - cost : 1 + cost);
    const pnl = (pos.side === 'long' ? fill - pos.entry : pos.entry - fill) * pos.qty;
    cash += pnl;
    trades.push({
      side: pos.side,
      entryTime: pos.time,
      exitTime: time,
      entry: pos.entry,
      exit: fill,
      pnl,
      return: pnl / pos.equity,
      bars: index - pos.index,
    });
    pos = null;
  };

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    if (i > 0) {
      const raw = target[i - 1]!;
      const want = opts.direction === 'long' ? Math.max(0, raw) : raw;
      const have: number = pos ? ((pos as { side: PositionSide }).side === 'long' ? 1 : -1) : 0;
      if (!Number.isNaN(want) && want !== have) {
        close(b.open, b.time, i);
        if (want !== 0 && cash > 0) {
          const side: PositionSide = want > 0 ? 'long' : 'short';
          const entry = b.open * (side === 'long' ? 1 + cost : 1 - cost);
          pos = { side, entry, qty: cash / entry, time: b.time, index: i, equity: cash };
        }
      }
    }
    const p = pos as { side: PositionSide; qty: number; entry: number } | null;
    if (p) exposed++;
    const open = p ? (p.side === 'long' ? b.close - p.entry : p.entry - b.close) * p.qty : 0;
    equity.push({ time: b.time, value: Math.max(0, cash + open), hold: (capital * b.close) / bars[0]!.open });
  }
  const last = bars[bars.length - 1]!;
  close(last.close, last.time, bars.length - 1);
  equity[equity.length - 1]!.value = Math.max(0, cash);

  let peak = capital;
  let maxDrawdown = 0;
  const returns: number[] = [];
  for (let i = 0; i < equity.length; i++) {
    const v = equity[i]!.value;
    peak = Math.max(peak, v);
    maxDrawdown = Math.max(maxDrawdown, peak ? 1 - v / peak : 0);
    if (i > 0 && equity[i - 1]!.value > 0) returns.push(v / equity[i - 1]!.value - 1);
  }
  const m = returns.reduce((a, b) => a + b, 0) / returns.length;
  const sd = Math.sqrt(returns.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, returns.length - 1));
  const gains = trades.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const losses = -trades.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0);
  return {
    equity,
    trades,
    netReturn: cash / capital - 1,
    holdReturn: last.close / bars[0]!.open - 1,
    maxDrawdown,
    winRate: trades.length ? trades.filter((t) => t.pnl > 0).length / trades.length : 0,
    profitFactor: losses ? gains / losses : gains ? Number.POSITIVE_INFINITY : 0,
    sharpe: sd ? (m / sd) * Math.sqrt(barsPerYear) : 0,
    exposure: exposed / bars.length,
  };
}
