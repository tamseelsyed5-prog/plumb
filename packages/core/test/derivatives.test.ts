import { describe, expect, it } from 'vitest';
import type { DerivativesQuote } from '../src/index.ts';
import {
  aggregateDerivatives,
  byExpiry,
  byStrike,
  derivativesTotals,
  fundingApr,
  fundingPer8h,
  fundingSpread,
  maxPain,
  parseOptionName,
  readPositioning,
} from '../src/index.ts';

const quote = (q: Partial<DerivativesQuote>): DerivativesQuote => ({
  base: 'BTC',
  venue: 'binance',
  symbol: 'BTCUSDT',
  markPrice: 100,
  indexPrice: 100,
  openInterest: 1000,
  fundingRate: 0.0001,
  fundingIntervalHours: 8,
  nextFundingTime: null,
  volume24h: 1000,
  change24h: 0,
  time: 0,
  ...q,
});

describe('funding', () => {
  it('normalizes intervals before comparing', () => {
    expect(fundingPer8h(0.0000125, 1)).toBeCloseTo(0.0001, 12);
    expect(fundingApr(0.0001, 8)).toBeCloseTo(0.1095, 6);
    expect(fundingApr(0.0000125, 1)).toBeCloseTo(0.1095, 6);
  });

  it('weights the aggregate by open interest', () => {
    const [a] = aggregateDerivatives([
      quote({ openInterest: 3000, fundingRate: 0.0001 }),
      quote({ venue: 'hyperliquid', openInterest: 1000, fundingRate: 0.0000625, fundingIntervalHours: 1 }),
    ]);
    // (0.0001 × 3000 + 0.0005 × 1000) / 4000
    expect(a!.funding8h).toBeCloseTo(0.0002, 12);
    expect(a!.openInterest).toBe(4000);
    expect(a!.oiToVolume).toBe(2);
  });

  it('ignores unknown figures instead of turning totals into NaN', () => {
    const [a] = aggregateDerivatives([
      quote({}),
      quote({ venue: 'okx', openInterest: Number.NaN, fundingRate: Number.NaN }),
    ]);
    expect(a!.openInterest).toBe(1000);
    expect(a!.funding8h).toBeCloseTo(0.0001, 12);
  });

  it('does not add up two assets that share a ticker', () => {
    const [a] = aggregateDerivatives([
      quote({ base: 'AI', venue: 'okx', markPrice: 0.02, openInterest: 50 }),
      quote({ base: 'AI', markPrice: 0.1, openInterest: 900 }),
      quote({ base: 'AI', venue: 'bybit', markPrice: 0.11, openInterest: 100 }),
    ]);
    expect(a!.quotes.map((q) => q.venue)).toEqual(['binance', 'bybit']);
    expect(a!.openInterest).toBe(1000);
  });

  it('finds the widest pair and caps it at the thinner venue', () => {
    const s = fundingSpread([
      quote({ fundingRate: 0.0003, openInterest: 500 }),
      quote({ venue: 'bybit', fundingRate: 0.0001 }),
      quote({ venue: 'hyperliquid', fundingRate: -0.0000125, fundingIntervalHours: 1, openInterest: 200 }),
    ])!;
    expect(s).toMatchObject({ longVenue: 'hyperliquid', shortVenue: 'binance', capacity: 200 });
    expect(s.apr).toBeCloseTo(0.438, 6);
    expect(fundingSpread([quote({})])).toBeNull();
    expect(fundingSpread([quote({}), quote({ venue: 'okx' })])).toBeNull();
  });
});

describe('options', () => {
  it('parses Deribit names', () => {
    expect(parseOptionName('BTC-25DEC26-50000-C')).toEqual({
      base: 'BTC',
      expiry: Date.UTC(2026, 11, 25, 8),
      strike: 50000,
      type: 'call',
    });
    expect(parseOptionName('XRP_USDC-1JAN27-2d5-P')).toMatchObject({ base: 'XRP', strike: 2.5, type: 'put' });
    expect(parseOptionName('BTC-PERPETUAL')).toBeNull();
    expect(parseOptionName('BTC-25XXX26-50000-C')).toBeNull();
  });

  it('max pain minimises the total payout', () => {
    const rows = [
      { strike: 90, callOi: 0, putOi: 10 },
      { strike: 100, callOi: 10, putOi: 10 },
      { strike: 110, callOi: 10, putOi: 0 },
    ];
    // Settling at 100 pays nobody; 90 or 110 pays $100.
    expect(maxPain(rows)).toBe(100);
    expect(
      maxPain([
        { strike: 90, callOi: 100, putOi: 0 },
        { strike: 100, callOi: 0, putOi: 1 },
      ]),
    ).toBe(90);
    expect(maxPain([{ strike: 1, callOi: 0, putOi: 0 }])).toBeNull();
  });

  it('groups by strike and expiry', () => {
    const q = (expiry: number, strike: number, type: 'call' | 'put', openInterest: number) => ({
      expiry,
      strike,
      type,
      openInterest,
      volume24h: 0,
      markIv: null,
    });
    const quotes = [q(2, 100, 'call', 4), q(2, 100, 'put', 2), q(1, 90, 'put', 5)];
    expect(byStrike(quotes)).toEqual([
      { strike: 90, callOi: 0, putOi: 5 },
      { strike: 100, callOi: 4, putOi: 2 },
    ]);
    const e = byExpiry(quotes);
    expect(e.map((x) => x.expiry)).toEqual([1, 2]);
    expect(e[1]!.putCallRatio).toBe(0.5);
    expect(e[0]!.putCallRatio).toBeNaN();
  });
});

describe('market totals', () => {
  const row = (openInterest: number, funding8h: number, volume24h = 1) =>
    ({
      base: 'X',
      quotes: [],
      openInterest,
      funding8h,
      volume24h,
      markPrice: 1,
      change24h: 0,
      oiToVolume: 1,
    }) as never;

  it('weights funding by open interest and skips assets without a rate', () => {
    const t = derivativesTotals([row(300, 0.0002), row(100, -0.0002), row(50, Number.NaN)]);
    expect(t.openInterest).toBe(450);
    expect(t.volume24h).toBe(3);
    expect(t.funding8h).toBeCloseTo(0.0001, 10);
    expect(derivativesTotals([]).funding8h).toBeNaN();
  });
});

it('reads price and open interest together', () => {
  expect(readPositioning(0.02, 0.03)).toBe('longs opening');
  expect(readPositioning(0.02, -0.03)).toBe('shorts covering');
  expect(readPositioning(-0.02, 0.03)).toBe('shorts opening');
  expect(readPositioning(-0.02, -0.03)).toBe('longs closing');
  expect(readPositioning(0.02, 0.001)).toBeNull();
  expect(readPositioning(Number.NaN, 0.1)).toBeNull();
});
