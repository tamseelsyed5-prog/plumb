import { describe, expect, it } from 'vitest';
import type { Bar, Strategy } from '../src/index.ts';
import { backtest, STRATEGIES } from '../src/index.ts';
import { barsFrom } from './helpers.ts';

const fixed = (targets: number[]): Strategy => ({
  id: 't',
  name: 't',
  description: '',
  params: [],
  target: () => targets,
});
const free = { fee: 0, slippage: 0, capital: 1000 };
const bar = (time: number, open: number, close: number): Bar => ({
  time,
  open,
  close,
  high: Math.max(open, close),
  low: Math.min(open, close),
  volume: 1,
});

describe('backtest', () => {
  it('fills at the open after the signal, never on the signal bar', () => {
    const bars = [bar(0, 100, 100), bar(1, 110, 120), bar(2, 130, 130), bar(3, 140, 150)];
    const r = backtest(bars, fixed([1, 1, 0, 0]), {}, 365, free)!;
    expect(r.trades).toHaveLength(1);
    expect(r.trades[0]).toMatchObject({ entry: 110, exit: 140, side: 'long', bars: 2 });
    expect(r.netReturn).toBeCloseTo(140 / 110 - 1, 12);
  });

  it('charges costs on both sides', () => {
    const bars = [bar(0, 100, 100), bar(1, 100, 100), bar(2, 100, 100)];
    const r = backtest(bars, fixed([1, 0, 0]), {}, 365, { capital: 1000, fee: 0.001, slippage: 0 })!;
    expect(r.netReturn).toBeCloseTo((0.999 - 1.001) / 1.001, 10);
    expect(r.winRate).toBe(0);
  });

  it('profits from shorts when price falls, unless long-only', () => {
    const bars = [bar(0, 100, 100), bar(1, 100, 90), bar(2, 90, 80)];
    expect(backtest(bars, fixed([-1, -1, -1]), {}, 365, free)!.netReturn).toBeCloseTo(0.2, 12);
    expect(backtest(bars, fixed([-1, -1, -1]), {}, 365, { ...free, direction: 'long' })!.trades).toEqual([]);
  });

  it('measures drawdown from the running peak and compares with holding', () => {
    const bars = [bar(0, 100, 100), bar(1, 100, 200), bar(2, 200, 150), bar(3, 150, 180)];
    const r = backtest(bars, fixed([1, 1, 1, 1]), {}, 365, free)!;
    expect(r.maxDrawdown).toBeCloseTo(0.25, 12);
    expect(r.holdReturn).toBeCloseTo(0.8, 12);
    expect(r.exposure).toBe(0.75);
    expect(r.equity.at(-1)!.value).toBeCloseTo(1800, 8);
  });

  it('refuses too little history', () => {
    expect(backtest(barsFrom([1, 2]), STRATEGIES[0]!, { fast: 2, slow: 5 }, 365)).toBeNull();
  });
});

describe('built-in strategies', () => {
  const wave = barsFrom(
    Array.from({ length: 600 }, (_, i) => 100 + Math.sin(i / 25) * 20),
    { wick: 0.002 },
  );
  const defaults = (s: Strategy) => Object.fromEntries(s.params.map((p) => [p.key, p.default]));

  it('only ever look at the past', () => {
    for (const s of STRATEGIES) {
      const full = s.target(wave, defaults(s));
      const cut = s.target(wave.slice(0, 400), defaults(s));
      expect(full.slice(0, 400)).toEqual(cut);
      expect(full.every((v) => v === 0 || v === 1 || v === -1)).toBe(true);
    }
  });

  it('all trade on a cyclical market', () => {
    for (const s of STRATEGIES)
      expect(backtest(wave, s, defaults(s), 8760)!.trades.length).toBeGreaterThan(0);
  });
});
