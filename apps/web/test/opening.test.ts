// @vitest-environment jsdom
import type { Instrument, MarketKind, VenueId } from '@plumb/core';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/feed.ts', () => ({ api: {}, feed: { onMode: () => () => {} } }));
const { indexInstruments, mainMarket } = await import('../src/lib/market.ts');
const { openingOf } = await import('../src/features/chart/opening.ts');
const { baseOf, setMarkets, symbolOf } = await import('../src/features/chart/engine/markets.ts');

const on = (venue: VenueId, kind: MarketKind, base = 'BTC') =>
  ({ key: `${venue}:${kind}:${base}`, venue, kind, base, quote: 'USDT' }) as Instrument;
/** What the page knows after these answers, with these exchanges still to come. */
const after = (answers: Instrument[], pending: VenueId[] = [], patient = pending.length > 0) => {
  setMarkets(answers);
  return indexInstruments(answers, pending, patient);
};

describe('the main market of an asset', () => {
  it('is a perpetual before a spot market, and Binance before others', () => {
    const [spot, coinbase, okx, binance] = [
      on('binance', 'spot'),
      on('coinbase', 'spot'),
      on('okx', 'perp'),
      on('binance', 'perp'),
    ];
    expect(mainMarket(after([coinbase, spot, okx, binance]), 'BTC')).toBe(binance);
    expect(mainMarket(after([coinbase, spot, okx]), 'BTC')).toBe(okx);
    expect(mainMarket(after([coinbase, spot]), 'BTC')).toBe(spot);
  });

  it('waits for a better exchange, but not for long, and never for a lesser one', () => {
    const okx = on('okx', 'perp');
    expect(mainMarket(after([okx], ['hyperliquid', 'coinbase']), 'BTC')).toBe(okx);
    expect(mainMarket(after([okx], ['binance']), 'BTC')).toBeUndefined();
    expect(mainMarket(after([okx], ['binance'], false), 'BTC')).toBe(okx);
    // Coinbase has no futures, so it cannot come before anyone's.
    expect(mainMarket(after([on('binance', 'spot')], ['coinbase']), 'BTC')).toBeDefined();
    expect(mainMarket(after([on('coinbase', 'spot')], ['hyperliquid']), 'BTC')).toBeUndefined();
  });

  it('is only missing for certain once everybody has answered', () => {
    expect(mainMarket(undefined, 'BTC')).toBeUndefined();
    expect(mainMarket(after([on('okx', 'perp')], ['coinbase'], false), 'SOL')).toBeUndefined();
    expect(mainMarket(after([on('okx', 'perp')]), 'SOL')).toBeNull();
  });
});

describe('the chart opens', () => {
  const [binance, okx] = [on('binance', 'perp'), on('okx', 'perp')];

  it('with the market in the address, however long its exchange takes', () => {
    const address = { base: 'BTC', key: okx.key };
    expect(openingOf(after([binance, okx]), address, null)?.market).toBe(okx);
    expect(openingOf(after([binance], ['okx'], false), address, null)).toBeUndefined();
    // It cannot be reached.
    expect(openingOf(after([binance]), address, null)?.market).toBe(binance);
  });

  it('with what was open last when the address names nothing', () => {
    const sol = on('okx', 'perp', 'SOL');
    const last = symbolOf(sol);
    expect(openingOf(after([binance, sol]), {}, last)).toEqual({ market: sol, replaces: false });
    expect(openingOf(after([binance], ['okx'], false), {}, last)).toBeUndefined();
  });

  it('with the same asset elsewhere when that exchange is away', () => {
    const sol = on('hyperliquid', 'perp', 'SOL');
    expect(openingOf(after([binance, sol]), {}, 'okx:SOLUSDT.P')).toEqual({ market: sol, replaces: true });
    // Nobody trades it any more.
    expect(openingOf(after([binance]), {}, 'okx:LUNAUSDT.P')?.market).toBe(binance);
  });

  it('with Bitcoin the first time, on an exchange that can be reached', () => {
    expect(openingOf(after([okx]), {}, null)).toEqual({ market: okx, replaces: true });
    expect(openingOf(after([okx], ['binance']), {}, null)).toBeUndefined();
    const eth = on('okx', 'perp', 'ETH');
    expect(openingOf(after([eth]), {}, null)?.market).toBe(eth);
  });

  it('with nothing for an asset without a market', () => {
    expect(openingOf(after([okx]), { base: 'NOPE' }, null)).toBeNull();
  });
});

it('the asset can be read from a symbol whose market is not known', () => {
  const symbols = ['bybit:BTCUSDT.P', 'COINBASE:ETHUSD', 'okx:USDCUSDT', 'binance:SOLFDUSD', 'usdeusdt.p'];
  expect(symbols.map(baseOf)).toEqual(['BTC', 'ETH', 'USDC', 'SOL', 'USDE']);
});
