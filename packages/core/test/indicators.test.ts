import { describe, expect, it } from 'vitest';
import {
  atr,
  bollinger,
  cumulativeVolumeDelta,
  ema,
  macd,
  priorExtremes,
  realizedVolatility,
  rsi,
  sma,
} from '../src/index.ts';
import { barsFrom } from './helpers.ts';

// The worked example published in StockCharts' RSI article (QQQQ closes).
const QQQQ = [
  44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931, 46.0328,
  45.614, 46.282, 46.282, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439, 46.2122,
];

describe('rsi', () => {
  it('matches the published worked example', () => {
    const r = rsi(QQQQ, 14);
    expect(r.slice(0, 14).every(Number.isNaN)).toBe(true);
    const expected = [70.53, 66.32, 66.55, 69.41, 66.36, 57.97, 62.93];
    for (const [i, v] of expected.entries()) expect(r[14 + i]).toBeCloseTo(v, 1);
  });

  it('handles one-sided and flat series', () => {
    expect(rsi(Array.from({ length: 20 }, (_, i) => i + 1)).at(-1)).toBe(100);
    expect(rsi(Array.from({ length: 20 }, () => 5)).at(-1)).toBe(50);
    expect(rsi([1, 2, 3]).every(Number.isNaN)).toBe(true);
  });
});

describe('moving averages', () => {
  it('sma and ema seed at the same point', () => {
    const xs = [1, 2, 3, 4, 5];
    expect(sma(xs, 3)).toEqual([Number.NaN, Number.NaN, 2, 3, 4]);
    expect(ema(xs, 3)).toEqual([Number.NaN, Number.NaN, 2, 3, 4]);
    expect(ema([1, 2], 3).every(Number.isNaN)).toBe(true);
  });

  it('macd aligns the signal line to the input', () => {
    const xs = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 5) * 10);
    const m = macd(xs);
    expect(m.signal.length).toBe(60);
    expect(m.signal.findIndex((v) => !Number.isNaN(v))).toBe(25 + 8);
    expect(m.histogram[50]).toBeCloseTo(m.macd[50]! - m.signal[50]!, 12);
  });
});

it('bollinger uses the population deviation', () => {
  const b = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
  expect(b.middle[7]).toBe(5);
  expect(b.upper[7]).toBe(9);
  expect(b.lower[7]).toBe(1);
});

it('atr includes gaps from the previous close', () => {
  const bars = [
    { time: 0, open: 10, high: 11, low: 9, close: 10, volume: 1 },
    { time: 1, open: 14, high: 15, low: 13, close: 14, volume: 1 },
    { time: 2, open: 14, high: 15, low: 13, close: 14, volume: 1 },
  ];
  // True ranges are 5 (gap up from 10 to 15) and 2.
  expect(atr(bars, 2)[2]).toBe(3.5);
});

it('priorExtremes excludes the current bar', () => {
  const e = priorExtremes(barsFrom([1, 5, 3, 9]), 2);
  expect(e.high[3]).toBe(5);
  expect(e.low[3]).toBe(1);
});

it('realizedVolatility is zero for steady growth', () => {
  expect(realizedVolatility([100, 110, 121, 133.1], 365)).toBeCloseTo(0, 6);
});

it('cumulativeVolumeDelta skips bars without taker data', () => {
  const [a, b, c] = barsFrom([1, 2, 3], { volume: 10 });
  expect(cumulativeVolumeDelta([{ ...a!, takerBuyVolume: 7 }, b!, { ...c!, takerBuyVolume: 2 }])).toEqual([
    4, 4, -2,
  ]);
});
