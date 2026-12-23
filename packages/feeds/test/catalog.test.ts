import { type AssetClass, isAssetName, isStable, isSteady, isWrapped } from '@plumb/core';
import { describe, expect, it } from 'vitest';
import { assetOf, CATALOG, catalogById, catalogEntry, coinGeckoId, SMALLER_COINS } from '../src/catalog.ts';
import { ANCHORS } from '../src/sim/anchors.ts';

describe('catalog', () => {
  it('names every asset once, with figures that make sense', () => {
    expect(new Set(CATALOG.map((c) => c.base)).size).toBe(CATALOG.length);
    const crypto = CATALOG.filter((c) => c.assetClass === 'crypto');
    expect(new Set(crypto.map((c) => c.id)).size).toBe(crypto.length);
    for (const c of CATALOG) {
      expect(isAssetName(c.base), c.base).toBe(true);
      expect(c.name && c.sectors.every(Boolean), c.base).toBe(true);
      if (c.assetClass !== 'crypto') continue;
      expect(c.circulating, c.base).toBeGreaterThan(0);
      expect(c.max ?? Number.POSITIVE_INFINITY, c.base).toBeGreaterThanOrEqual(c.circulating!);
    }
  });

  it('agrees with the lists of pegged and wrapped tokens', () => {
    for (const c of CATALOG.filter((c) => c.sectors.includes('Stablecoin')))
      expect(isStable(c.base), c.base).toBe(true);
    expect(isStable('FRAX')).toBe(false);
    expect(isSteady('PC0000061')).toBe(true);
    expect(isWrapped('PAXG')).toBe(true);
  });

  it('knows the smaller coins by name, and none of them twice', () => {
    expect(SMALLER_COINS.length).toBeGreaterThan(500);
    const every = [...CATALOG, ...SMALLER_COINS];
    expect(new Set(every.map((c) => c.base)).size).toBe(every.length);
    const ids = every.map((c) => coinGeckoId(c.base)).filter((id) => id !== undefined);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of SMALLER_COINS) {
      expect(isAssetName(c.base) && c.name, c.base).toBeTruthy();
      expect(c.id, c.base).toMatch(/^[a-z0-9-]*$/);
      if (c.id) expect(catalogById(c.id)).toBe(c);
      // No exchange may call one of them by a name that leads elsewhere.
      expect(assetOf(c.base).base, c.base).toBe(c.base);
    }
    expect(catalogEntry('AAPLB')).toMatchObject({ name: 'Apple (bStocks)', assetClass: 'stock' });
    expect([coinGeckoId('AAPL'), coinGeckoId('BTC'), coinGeckoId('BASED1')]).toEqual([
      undefined,
      'bitcoin',
      undefined,
    ]);
  });

  it('describes everything the simulator trades', () => {
    expect(ANCHORS.filter((a) => !catalogEntry(a.base)).map((a) => a.base)).toEqual([]);
  });
});

describe('one name per asset', () => {
  it.each<[ticker: string, kind: AssetClass | undefined, base: string, assetClass: AssetClass | undefined]>([
    ['BTC', undefined, 'BTC', undefined],
    // The coin Quant, and Quantinuum on the stock market.
    ['QNT', 'crypto', 'QNT', undefined],
    ['QNT', 'stock', 'QNT.STOCK', 'stock'],
    // The catalog has BlackBerry with a suffix, which leaves the ticker to the coin BounceBit.
    ['BB', 'crypto', 'BB', undefined],
    ['BB', 'stock', 'BB.STOCK', 'stock'],
    // Meta Platforms holds the ticker, so the coin MetaDAO gives way.
    ['META', 'stock', 'META', 'stock'],
    ['META', 'crypto', 'META.COIN', undefined],
    ['TON', 'crypto', 'GRAM', undefined],
    ['XCU', 'commodity', 'COPPER', 'commodity'],
    ['NG', 'commodity', 'NATGAS', 'commodity'],
    // Exchanges file funds and indices under stocks.
    ['TQQQ', 'stock', 'TQQQ', 'index'],
    // A share that trades as a token is listed among the coins.
    ['AAPLB', undefined, 'AAPLB', 'stock'],
    // SynFutures has the ticker, so Ford gives way.
    ['F', 'crypto', 'F', undefined],
    ['F', 'stock', 'F.STOCK', 'stock'],
    // Coinbase spells some tickers out.
    ['MANTLE', 'crypto', 'MNT', undefined],
    ['BRANDNEW', 'stock', 'BRANDNEW', 'stock'],
    ['BRANDNEW', 'crypto', 'BRANDNEW', undefined],
  ])('%s as %s is %s', (ticker, kind, base, assetClass) => {
    expect(assetOf(ticker, kind)).toEqual({ base, ...(assetClass && { assetClass }) });
  });

  it('tells apart coins that share a ticker on different exchanges', () => {
    const on = (ticker: string) =>
      (['binance', 'okx', 'coinbase'] as const).map((v) => assetOf(ticker, 'crypto', v).base);
    expect(on('AI')).toEqual(['SLEEPLESSAI', 'AI', 'AI']);
    expect(on('AIGENSYN')).toEqual(['AI', 'AI', 'AI']);
    expect(on('UP')).toEqual(['UP', 'UP', 'SUPERFORM']);
    expect(on('EDGE')).toEqual(['EDGE', 'EDGE', 'DEFINITIVE']);
    for (const b of ['SLEEPLESSAI', 'SUPERFORM', 'DEFINITIVE']) expect(catalogEntry(b), b).toBeDefined();
  });
});
