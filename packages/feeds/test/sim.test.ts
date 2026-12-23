import { byStrike, DAY, HOUR, MINUTE, maxPain } from '@plumb/core';
import { describe, expect, it } from 'vitest';
import { catalogEntry } from '../src/catalog.ts';
import { ANCHOR_TIME, ANCHORS } from '../src/sim/anchors.ts';
import { SimSource } from '../src/sim/index.ts';
import { SimMarket } from '../src/sim/market.ts';
import { RandomWalk } from '../src/sim/noise.ts';

const market = new SimMarket();
const now = ANCHOR_TIME + 5 * HOUR + 17 * MINUTE + 3_210;
const btc = { venue: 'binance' as const, kind: 'perp' as const, base: 'BTC' };

const std = (xs: number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};

describe('price path', () => {
  it.each([MINUTE, HOUR, DAY, 7 * DAY, 30 * DAY])('moves like a random walk over %i ms', (span) => {
    const moves: number[] = [];
    for (let s = 0; s < 16; s++) {
      const w = new RandomWalk(`walk-${s}`);
      for (let i = 0; i < 300; i++) {
        const t = ANCHOR_TIME - i * Math.max(span, DAY / 7) * 1.13;
        moves.push(w.at(t) - w.at(t - span));
      }
    }
    expect(std(moves) / Math.sqrt(span / DAY)).toBeGreaterThan(0.85);
    expect(std(moves) / Math.sqrt(span / DAY)).toBeLessThan(1.15);
  });

  it('starts from the recorded close of every asset', () => {
    for (const a of ANCHORS) {
      const p = market.asset(a.base)!.price(ANCHOR_TIME);
      expect(Math.abs(p / a.price - 1), a.base).toBeLessThan(0.001);
    }
  });

  it('is the same for everyone', () => {
    const other = new SimMarket();
    expect(other.asset('SOL')!.price(now)).toBe(market.asset('SOL')!.price(now));
    expect(other.liquidations(now - HOUR, now)).toEqual(market.liquidations(now - HOUR, now));
  });
});

describe('daily closes', () => {
  it('cover every day since the first listing and end at the current price', async () => {
    const { data } = await new SimSource({ now: () => now }).api.dailyCloses({ base: 'BTC' });
    expect(data.closes).toHaveLength(Math.floor((now - data.first) / DAY) + 1);
    expect(data.closes.length).toBeGreaterThan(2_000);
    expect(data.closes.every((c) => c > 0)).toBe(true);
    expect(data.closes.at(-1)).toBe(market.asset('BTC')!.venuePrice('binance', 'spot', now));
  });
});

describe('bars', () => {
  it('are consistent, contiguous and end at the current price', () => {
    for (const tf of ['1m', '15m', '4h', '1d', '1w'] as const) {
      const bars = market.bars(btc, tf, { limit: 300 }, now);
      expect(bars).toHaveLength(300);
      for (const [i, b] of bars.entries()) {
        expect(b.high).toBeGreaterThanOrEqual(Math.max(b.open, b.close));
        expect(b.low).toBeLessThanOrEqual(Math.min(b.open, b.close));
        expect(b.volume).toBeGreaterThan(0);
        expect(b.takerBuyVolume!).toBeLessThan(b.volume);
        if (i) expect(b.time).toBeGreaterThan(bars[i - 1]!.time);
      }
      const last = bars.at(-1)!;
      expect(Math.abs(last.close / market.asset('BTC')!.price(now) - 1)).toBeLessThan(0.001);
    }
  });

  it('begin when the market was listed', () => {
    const listed = market.asset('BTC')!.listed;
    const all = market.bars(btc, '1w', { limit: 5_000 }, now);
    expect(all[0]!.time).toBeGreaterThanOrEqual(listed);
    expect(all[0]!.time).toBeLessThan(listed + 7 * DAY);
    expect(market.bars(btc, '1w', { to: all[0]!.time - 1, limit: 100 }, now)).toEqual([]);
    // Everything has more than a year, which the yearly change needs.
    for (const a of market.assets) expect(a.listed).toBeLessThan(now - 500 * DAY);
  });
  it('agree across timeframes', () => {
    const hour = market.bars(btc, '1h', { from: ANCHOR_TIME, to: ANCHOR_TIME }, now)[0]!;
    const minutes = market.bars(btc, '1m', { from: ANCHOR_TIME, to: ANCHOR_TIME + 59 * MINUTE }, now);
    expect(minutes).toHaveLength(60);
    expect(Math.abs(minutes[0]!.open / hour.open - 1)).toBeLessThan(0.0005);
    expect(Math.abs(minutes.at(-1)!.close / hour.close - 1)).toBeLessThan(0.0005);
  });
});

describe('market data', () => {
  it('ranks by market cap and leaves unranked what has none', () => {
    const u = market.universe(now);
    expect(u[0]).toMatchObject({ base: 'BTC', rank: 1 });
    const ranked = u.filter((a) => a.rank !== null);
    expect(ranked.every((a, i) => !i || ranked[i - 1]!.marketCap! >= a.marketCap!)).toBe(true);
    expect(u.find((a) => a.base === 'NVDA')).toMatchObject({
      assetClass: 'stock',
      marketCap: null,
      rank: null,
    });
    expect(u.find((a) => a.base === 'USDT')!.price).toBeCloseTo(1, 2);
    for (const a of ANCHORS) expect(catalogEntry(a.base), a.base).toBeDefined();
  });

  it('keeps books sorted, positive and uncrossed on one venue', () => {
    for (const base of ['BTC', 'DOGE', 'SHIB', 'NVDA']) {
      const a = market.asset(base)!;
      for (const step of [a.tick, a.tick * 5, a.tick * 10]) {
        const b = a.book(['binance'], 'perp', now, step, 40);
        expect(b.bids).toHaveLength(40);
        expect(b.asks[0]![0]).toBeGreaterThan(b.bids[0]![0]);
        expect(b.bids.every(([p, s], i) => s > 0 && (!i || p < b.bids[i - 1]![0]))).toBe(true);
        expect(b.asks.every(([p, s], i) => s > 0 && (!i || p > b.asks[i - 1]![0]))).toBe(true);
      }
    }
  });

  it('keeps funding, positioning and open interest in believable ranges', () => {
    const quotes = market.derivatives(now);
    expect(quotes.length).toBeGreaterThan(300);
    for (const q of quotes) {
      expect(Math.abs(q.fundingRate)).toBeLessThanOrEqual(0.004);
      expect(q.openInterest).toBeGreaterThan(0);
      expect(q.nextFundingTime!).toBeGreaterThan(now);
    }
    for (const s of market.longShortHistory('ETH', HOUR, 50, now))
      for (const p of s.points) expect(p.long > 0.1 && p.long < 0.9).toBe(true);
  });

  it('has liquidations only from the exchanges that publish them', () => {
    const venues = new Set(market.liquidations(ANCHOR_TIME - HOUR, ANCHOR_TIME).map((l) => l.venue));
    expect([...venues].sort()).toEqual(['binance', 'bybit', 'okx']);
  });

  it('produces liquidation events that add up to the reported history', () => {
    const from = ANCHOR_TIME - 6 * HOUR;
    const events = market.liquidations(from, ANCHOR_TIME).reduce((s, l) => s + l.notional, 0);
    const buckets = market
      .liquidationHistory(null, HOUR, 6, ANCHOR_TIME - 1)
      .reduce((s, b) => s + b.long + b.short, 0);
    expect(events / buckets).toBeGreaterThan(0.4);
    expect(events / buckets).toBeLessThan(2.5);
  });

  it('reports the same liquidations whatever the bucket size', () => {
    const at = ANCHOR_TIME - 17 * MINUTE;
    const total = (step: number, limit: number) => {
      const from = Math.floor(at / (4 * HOUR)) * 4 * HOUR - 8 * HOUR;
      return market
        .liquidationHistory(null, step, limit, at)
        .filter((b) => b.time >= from)
        .reduce((s, b) => ({ long: s.long + b.long, short: s.short + b.short }), { long: 0, short: 0 });
    };
    const reference = total(4 * HOUR, 6);
    for (const step of [5 * MINUTE, 15 * MINUTE, HOUR]) {
      const other = total(step, (14 * HOUR) / step);
      expect(other.long).toBeCloseTo(reference.long, 0);
      expect(other.short).toBeCloseTo(reference.short, 0);
    }
  });

  it('lists options with a max pain near the money', () => {
    const quotes = market.options('BTC', now);
    const expiries = [...new Set(quotes.map((q) => q.expiry))];
    expect(expiries.length).toBeGreaterThan(6);
    const spot = market.asset('BTC')!.price(now);
    const pain = maxPain(byStrike(quotes.filter((q) => q.expiry === expiries[3])))!;
    expect(Math.abs(pain / spot - 1)).toBeLessThan(0.25);
    expect(market.options('DOGE', now)).toEqual([]);
  });
});
