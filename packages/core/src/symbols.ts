import type { AssetClass } from './types.ts';

/** Assets pegged to a currency. Excluded from altcoin statistics and colored neutrally. */
export const STABLECOINS: ReadonlySet<string> = new Set([
  'USDT',
  'USDC',
  'DAI',
  'USDS',
  'USDE',
  'SUSDE',
  'FDUSD',
  'TUSD',
  'USDD',
  'PYUSD',
  'USD1',
  'USD0',
  'USDG',
  'USDGO',
  'RLUSD',
  'USDTB',
  // The dollar that was called FRAX until its sister coin took over the name.
  'LFRAX',
  'FRXUSD',
  'GUSD',
  'LUSD',
  'USDP',
  'EURC',
  'EURCV',
  'EURI',
  'AEUR',
  'JPYSC',
  'CHFAU',
  'USDF',
  'BFUSD',
  'USDL',
  'CRVUSD',
  'GHO',
  'U',
  'OUSD',
  'SOFID',
  'USAT',
  'YLDS',
  'USX',
  'CASH',
  'AUSD',
  'UUSD',
  'AVUSD',
]);

/** Shares in funds and loans that trade as tokens. Their price follows interest rates, not the crypto market. */
export const FUNDS: ReadonlySet<string> = new Set([
  'FIGR_HELOC',
  'BUIDL',
  'USYC',
  'USDY',
  'EURSAFO',
  'SAFO',
  'USTB',
  'USTBL',
  'EUTBL',
  'OUSG',
  'JAAA',
  'STAC',
  'ONYC',
  'MGLO',
  'NOPAL',
  'REUSD',
  'THBILL',
  'USD3',
  'APYUSD',
  'APXUSD',
  'USD.INFRA',
]);
/** One issuer numbers its loans instead of naming them. */
const NUMBERED_LOAN = /^PC\d{7}$/;

/** Tokens that track something else one-for-one: another coin, which would count twice, or gold and silver. */
export const WRAPPED: ReadonlySet<string> = new Set([
  'WBTC',
  'WETH',
  'STETH',
  'WSTETH',
  'WEETH',
  'RETH',
  'CBETH',
  'CBBTC',
  'BTCB',
  'LBTC',
  'TBTC',
  'SOLVBTC',
  'FBTC',
  'EBTC',
  'WBETH',
  'EZETH',
  'RSETH',
  'METH',
  'OSETH',
  'JITOSOL',
  'MSOL',
  'BNSOL',
  'BBSOL',
  'JUPSOL',
  'WBNB',
  'WTRX',
  'SUSDS',
  'SUSDE',
  'XAUT',
  'PAXG',
  'KAU',
  'KAG',
]);

/** Some coins are named in Chinese, and a few names contain a dot, an underscore or a dollar sign. */
const ASSET_NAME = /^[\p{L}\p{N}_$.-]{1,30}$/u;
export const isAssetName = (v: unknown): v is string => typeof v === 'string' && ASSET_NAME.test(v);

/** Prefixes venues put on low-priced perps so the quoted price has usable precision. */
const SCALE_PREFIX = /^(1000000|100000|10000|1000|1M)(?=[A-Z])/;

/**
 * Splits a venue's base symbol into the plain asset and its scale.
 * `1000PEPE` → PEPE × 1000, Hyperliquid's `kPEPE` → PEPE × 1000, `1INCH` → 1INCH × 1.
 */
export function splitScaledBase(raw: string): { base: string; multiplier: number } {
  const k = /^k([A-Z0-9]{2,})$/.exec(raw);
  if (k) return { base: k[1]!, multiplier: 1000 };
  const m = SCALE_PREFIX.exec(raw);
  if (m) return { base: raw.slice(m[1]!.length), multiplier: m[1] === '1M' ? 1_000_000 : Number(m[1]) };
  return { base: raw.toUpperCase(), multiplier: 1 };
}

export const isStable = (base: string): boolean => STABLECOINS.has(base.toUpperCase());
/** Holds its price by design, so it says nothing about the mood of the market. */
export const isSteady = (base: string): boolean =>
  isStable(base) || FUNDS.has(base.toUpperCase()) || NUMBERED_LOAN.test(base);
export const isWrapped = (base: string): boolean => WRAPPED.has(base.toUpperCase());
/** Moves with the crypto market, unlike a stock, a digital dollar or a share in a loan. */
export const isRiskAsset = (a: { base: string; assetClass: AssetClass }): boolean =>
  a.assetClass === 'crypto' && !isSteady(a.base);
/** Counts toward altcoin statistics: not Bitcoin, not pegged to money, not a claim on something else. */
export const isAltcoin = (base: string): boolean => base !== 'BTC' && !isSteady(base) && !isWrapped(base);
