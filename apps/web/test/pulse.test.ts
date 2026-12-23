// @vitest-environment jsdom
import type { DerivativesQuote, Liquidation } from '@plumb/core';
import { expect, it, vi } from 'vitest';

const listeners = new Map<string, (payload: never) => void>();
const send = (type: string, payload: unknown) => listeners.get(type)!(payload as never);

const now = Date.now();
const liquidation = (id: string, base: string, notional: number): Liquidation => ({
  id,
  base,
  notional,
  time: now,
  venue: 'okx',
  side: 'long',
  price: 1,
});
const quote = (base: string, volume24h: number): DerivativesQuote => ({
  venue: 'okx',
  base,
  symbol: base,
  markPrice: 1,
  indexPrice: 1,
  openInterest: 1e9,
  volume24h,
  change24h: 0,
  fundingRate: 0,
  fundingIntervalHours: 8,
  nextFundingTime: null,
  time: now,
});

vi.mock('../src/lib/feed.ts', () => ({
  api: {
    universe: async () => ({ data: [] }),
    recentLiquidations: async () => ({
      data: [liquidation('small for BTC', 'BTC', 900_000), liquidation('large for ACT', 'ACT', 300_000)],
    }),
  },
  feed: {
    mode: { mode: 'live' },
    onMode: () => () => {},
    subscribe: ({ type }: { type: string }, cb: (payload: never) => void) => {
      listeners.set(type, cb);
      return () => {};
    },
  },
}));
const { startPulse, useEvents } = await import('../src/lib/pulse.ts');
const { liquidations } = await import('../src/lib/market.ts');

it('Pulse judges liquidations by the size of their market, those before the app opened as well', async () => {
  const shown = () => useEvents.getState().items.map((e) => e.id);
  startPulse();
  await vi.waitFor(() => expect(useEvents.getState().ready).toBe(true));
  send('liquidations', [liquidation('live', 'ACT', 400_000)]);
  // How much of each asset is traded is not known yet.
  expect(shown()).toEqual([]);
  send('derivatives', [quote('BTC', 1e10), quote('ACT', 1e7)]);
  expect(shown().sort()).toEqual(['liq-large for ACT', 'liq-live']);
  send('liquidations', [liquidation('one more', 'BTC', 5_000_000)]);
  expect(shown()).toHaveLength(3);
});

it('liquidations are listed by the time they happened, not by when an exchange got around to them', () => {
  const at = (id: string, ago: number) => ({
    ...liquidation(id, 'ETH', 1),
    time: now + 60_000 - ago * 1_000,
  });
  send('liquidations', [at('b', 20), at('d', 5)]);
  send('liquidations', [at('a', 40), at('c', 10)]);
  expect(
    liquidations
      .get()
      .map((l) => l.id)
      .slice(0, 4),
  ).toEqual(['d', 'c', 'b', 'a']);
});
