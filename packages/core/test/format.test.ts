import { describe, expect, it } from 'vitest';
import {
  formatAgo,
  formatCompact,
  formatDuration,
  formatFunding,
  formatLevel,
  formatMoney,
  formatPercent,
  formatPrice,
  formatQuantity,
  formatSize,
  formatUsd,
  formatUsdPrice,
  tickDecimals,
} from '../src/index.ts';

describe('prices', () => {
  it('keeps precision that suits the magnitude', () => {
    expect(formatPrice(45047.5234)).toBe('45,047.52');
    expect(formatPrice(3.27159)).toBe('3.2716');
    expect(formatPrice(0.42135)).toBe('0.4214');
    expect(formatPrice(0)).toBe('0.00');
  });

  it('collapses leading zeros of tiny prices', () => {
    expect(formatPrice(0.000001984)).toBe('0.0₅1984');
    expect(formatPrice(0.00001)).toBe('0.0₄1');
    // Rounds up across a power of ten, which removes one zero.
    expect(formatPrice(0.0000099996)).toBe('0.0₄1');
  });

  it('honours an exchange tick', () => {
    expect(formatPrice(45047.5, { tick: 0.1 })).toBe('45,047.5');
    expect(formatPrice(45047.5, { tick: 1 })).toBe('45,048');
    expect(tickDecimals(0.00001)).toBe(5);
    expect(tickDecimals(0.5)).toBe(1);
  });

  it('shows a dash, never NaN, for missing values', () => {
    for (const f of [
      formatPrice,
      formatUsdPrice,
      formatUsd,
      formatPercent,
      formatFunding,
      formatCompact,
      formatMoney,
      formatSize,
    ]) {
      expect(f(null)).toBe('–');
      expect(f(Number.NaN)).toBe('–');
      expect(f(Number.POSITIVE_INFINITY)).toBe('–');
    }
    expect(formatDuration(Number.NaN)).toBe('–');
  });
});

describe('quantities', () => {
  it('uses three significant digits', () => {
    expect(formatUsd(5_170_000_000)).toBe('$5.17B');
    expect(formatUsd(1_602_400_000_000)).toBe('$1.60T');
    expect(formatCompact(999_950)).toBe('1.00M');
    expect(formatCompact(12_340)).toBe('12.3K');
    expect(formatCompact(0)).toBe('0');
  });

  it('signs with a real minus and drops the sign when the value rounds to zero', () => {
    expect(formatPercent(0.0213)).toBe('+2.13%');
    expect(formatPercent(-0.0213)).toBe('−2.13%');
    expect(formatPercent(-0.00001)).toBe('0.00%');
    expect(formatPercent(0.5, { sign: false })).toBe('50.00%');
    expect(formatFunding(0.0001)).toBe('+0.0100%');
    expect(formatMoney(-12.5)).toBe('−$12.50');
    expect(formatMoney(-0.001)).toBe('$0.00');
    expect(formatUsd(-1500, { sign: true })).toBe('−$1.50K');
    const small = [89.1, 25, 0.5, 99.996, 450.2, 0].map((v) => formatUsd(v));
    expect(small).toEqual(['$89.10', '$25', '$0.50', '$100', '$450', '$0']);
  });

  it('scales size precision', () => {
    expect(formatSize(0.01234)).toBe('0.0123');
    expect(formatSize(12.3456)).toBe('12.346');
    expect(formatSize(2_500_000)).toBe('2.50M');
  });
});

describe('time', () => {
  it('formats countdowns and ages', () => {
    expect(formatDuration(3 * 3600_000 + 5 * 60_000 + 9_000)).toBe('3h 5m');
    expect(formatDuration(8 * 3600_000)).toBe('8h');
    expect(formatDuration(65_000)).toBe('1m');
    expect(formatDuration(9_000)).toBe('9s');
    expect(formatDuration(50 * 3600_000)).toBe('2d 2h');
    expect(formatDuration(150 * 86_400_000)).toBe('150d');
    expect(formatDuration(-5)).toBe('0s');
    expect(formatAgo(0, 2_000)).toBe('now');
    expect(formatAgo(0, 90_000)).toBe('1m ago');
    expect(formatAgo(10_000, 0)).toBe('now');
  });
});

it('keeps whole levels whole', () => {
  expect(formatLevel(45_000)).toBe('45,000');
  expect(formatLevel(1562.5)).toBe(formatPrice(1562.5));
  expect(formatLevel(1)).toBe(formatPrice(1));
  expect(formatLevel(null)).toBe('–');
});

it('shows amounts in full', () => {
  expect(formatQuantity(0.12345678)).toBe('0.12345678');
  expect(formatQuantity(1.5)).toBe('1.5');
  expect(formatQuantity(3)).toBe('3');
  expect(formatQuantity(1_234_567.891)).toBe('1,234,567.89');
});
