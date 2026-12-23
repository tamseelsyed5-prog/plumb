import { describe, expect, it } from 'vitest';
import type { AlertMemory, AlertRule } from '../src/index.ts';
import { describeAlert, evaluateAlert, readLastHour } from '../src/index.ts';

const rule = (r: Partial<AlertRule> = {}): AlertRule => ({
  id: 'a',
  base: 'BTC',
  metric: 'price',
  condition: 'crosses-above',
  value: 100,
  repeat: 'once',
  cooldownMs: 1000,
  enabled: true,
  createdAt: 0,
  updatedAt: 0,
  expiresAt: null,
  ...r,
});
function feed(r: AlertRule, values: number[], step = 100) {
  let memory: AlertMemory = { lastValue: null, lastFiredAt: null };
  return values.map((v, i) => {
    const out = evaluateAlert(r, memory, v, i * step);
    memory = out.memory;
    return out.firing !== null;
  });
}

describe('evaluateAlert', () => {
  it('needs a real crossing, not just being past the level', () => {
    expect(feed(rule(), [105, 106])).toEqual([false, false]);
    expect(feed(rule(), [99, 100])).toEqual([false, true]);
    expect(feed(rule(), [105, 99, 101])).toEqual([false, false, true]);
    expect(feed(rule({ condition: 'crosses-below' }), [101, 99])).toEqual([false, true]);
    expect(feed(rule({ condition: 'crosses', repeat: 'every', cooldownMs: 0 }), [99, 101, 99])).toEqual([
      false,
      true,
      true,
    ]);
  });

  it('fires a one-shot rule once', () => {
    expect(feed(rule(), [99, 101, 99, 101])).toEqual([false, true, false, false]);
  });

  it('holds a repeating rule for its cooldown', () => {
    expect(
      feed(rule({ condition: 'above', repeat: 'every', cooldownMs: 250 }), [101, 101, 101, 101, 101]),
    ).toEqual([true, false, false, true, false]);
  });

  it('respects disabled and expired rules, but keeps tracking the value', () => {
    expect(feed(rule({ enabled: false }), [99, 101])).toEqual([false, false]);
    expect(feed(rule({ expiresAt: 100 }), [99, 101])).toEqual([false, false]);
    const m = evaluateAlert(rule({ enabled: false }), { lastValue: null, lastFiredAt: null }, 42, 0).memory;
    expect(m.lastValue).toBe(42);
  });

  it('ignores missing readings', () => {
    expect(feed(rule(), [99, Number.NaN, 101])).toEqual([false, false, true]);
  });

  it('knows only of rises while a part of the figure is missing', () => {
    const fires = (condition: AlertRule['condition'], before: number, value: number) =>
      evaluateAlert(rule({ condition }), { lastValue: before, lastFiredAt: null }, value, 0, true).firing !==
      null;
    expect(fires('above', 0, 101)).toBe(true);
    expect(fires('crosses-above', 99, 101)).toBe(true);
    expect(fires('crosses', 99, 101)).toBe(true);
    expect(fires('below', 0, 99)).toBe(false);
    expect(fires('crosses-below', 101, 99)).toBe(false);
    expect(fires('crosses', 101, 99)).toBe(false);
  });
});

it('adds up the last hour of liquidations and says when it was not all recorded', () => {
  const minutes = (n: number) => Array.from({ length: n }, (_, i) => ({ time: i, long: 1, short: 2 }));
  expect(readLastHour(minutes(12))).toEqual({ value: 36, atLeast: false });
  expect(readLastHour(minutes(11))).toEqual({ value: 33, atLeast: false });
  expect(readLastHour(minutes(3))).toEqual({ value: 9, atLeast: true });
  expect(readLastHour([])).toEqual({ value: 0, atLeast: true });
});

it('describes a rule in plain words', () => {
  expect(describeAlert(rule({ value: 50_000 }))).toBe('BTC price rises above $50,000.00');
  expect(describeAlert(rule({ metric: 'funding8h', condition: 'below', value: -0.0001 }))).toBe(
    'BTC funding (8h) is below −0.0100%',
  );
  expect(describeAlert(rule({ metric: 'rsi4h', condition: 'crosses-below', value: 30 }))).toBe(
    'BTC RSI (4h) falls below 30',
  );
  expect(describeAlert(rule({ metric: 'openInterest', condition: 'above', value: 2.5e9 }))).toBe(
    'BTC open interest is above $2.50B',
  );
});
