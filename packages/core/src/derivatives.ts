import type { DerivativesQuote, PerpVenueId } from './types.ts';

/** Hyperliquid pays hourly, most others every 8 h. Rates are only comparable over the same period. */
export const fundingPer8h = (rate: number, intervalHours: number): number => (rate * 8) / intervalHours;
/** Simple (non-compounded) yearly rate, the figure venues and data sites quote as APR. */
export const fundingApr = (rate: number, intervalHours: number): number => (rate * 24 * 365) / intervalHours;

export interface AssetDerivatives {
  base: string;
  quotes: DerivativesQuote[];
  openInterest: number;
  volume24h: number;
  /** Open-interest-weighted, normalized to 8 h. */
  funding8h: number;
  /** Volume-weighted mark price. */
  markPrice: number;
  change24h: number;
  /** OI ÷ 24 h volume. High values mean positions are being held, not churned. */
  oiToVolume: number;
}

/** Perpetuals on the same asset are never this far apart for long. */
const APART = 1.3;

/** Leaves out quotes whose price says they belong to another asset with the same ticker. The largest market decides. */
function sameAsset(quotes: DerivativesQuote[]): DerivativesQuote[] {
  if (quotes.length < 2) return quotes;
  const largest = quotes.reduce((a, b) => ((b.openInterest || 0) > (a.openInterest || 0) ? b : a));
  const off = (q: DerivativesQuote) =>
    Math.max(q.markPrice / largest.markPrice, largest.markPrice / q.markPrice);
  return quotes.filter((q) => !(off(q) > APART));
}

export function aggregateDerivatives(quotes: readonly DerivativesQuote[]): AssetDerivatives[] {
  const groups = new Map<string, DerivativesQuote[]>();
  for (const q of quotes) {
    const g = groups.get(q.base);
    if (g) g.push(q);
    else groups.set(q.base, [q]);
  }
  const out: AssetDerivatives[] = [];
  for (const [base, all] of groups) {
    const qs = sameAsset(all);
    let oi = 0;
    let vol = 0;
    let fr = 0;
    let frW = 0;
    let px = 0;
    let ch = 0;
    let pw = 0;
    for (const q of qs) {
      if (Number.isFinite(q.openInterest)) oi += q.openInterest;
      if (Number.isFinite(q.volume24h)) vol += q.volume24h;
      if (Number.isFinite(q.fundingRate)) {
        // Fall back to a token weight so a venue without an OI figure still contributes when it is the only one.
        const w = q.openInterest > 0 ? q.openInterest : 1;
        fr += fundingPer8h(q.fundingRate, q.fundingIntervalHours) * w;
        frW += w;
      }
      const w = q.volume24h > 0 ? q.volume24h : 1;
      px += q.markPrice * w;
      ch += (Number.isFinite(q.change24h) ? q.change24h : 0) * w;
      pw += w;
    }
    out.push({
      base,
      quotes: qs,
      openInterest: oi,
      volume24h: vol,
      funding8h: frW ? fr / frW : Number.NaN,
      markPrice: pw ? px / pw : Number.NaN,
      change24h: pw ? ch / pw : Number.NaN,
      oiToVolume: vol ? oi / vol : Number.NaN,
    });
  }
  return out.sort((a, b) => b.openInterest - a.openInterest);
}

export interface MarketDerivatives {
  openInterest: number;
  volume24h: number;
  /** Open-interest-weighted, normalized to 8 h. */
  funding8h: number;
}

/** Every perpetual together. */
export function derivativesTotals(rows: readonly AssetDerivatives[]): MarketDerivatives {
  let openInterest = 0;
  let volume24h = 0;
  let paid = 0;
  let weight = 0;
  for (const r of rows) {
    openInterest += r.openInterest;
    volume24h += r.volume24h;
    if (!Number.isFinite(r.funding8h)) continue;
    paid += r.funding8h * r.openInterest;
    weight += r.openInterest;
  }
  return { openInterest, volume24h, funding8h: weight ? paid / weight : Number.NaN };
}

export type Positioning = 'longs opening' | 'shorts covering' | 'shorts opening' | 'longs closing';

/**
 * What a move in price and open interest over the same period usually means: rising open interest is new
 * positions, falling is old ones closing, and the direction of price says which side was in a hurry. Null when
 * either barely moved.
 */
export function readPositioning(priceChange: number, oiChange: number): Positioning | null {
  if (!(Math.abs(oiChange) >= 0.01) || !(Math.abs(priceChange) >= 0.01)) return null;
  if (priceChange > 0) return oiChange > 0 ? 'longs opening' : 'shorts covering';
  return oiChange > 0 ? 'shorts opening' : 'longs closing';
}

export interface FundingSpread {
  base: string;
  /** Hold the long where funding is lowest. */
  longVenue: PerpVenueId;
  /** Hold the short where funding is highest. */
  shortVenue: PerpVenueId;
  /** Yearly funding collected by the pair, before fees and price divergence. */
  apr: number;
  /** Smaller of the two venues' OI: how much size the idea could plausibly carry. */
  capacity: number;
}

export function fundingSpread(quotes: readonly DerivativesQuote[]): FundingSpread | null {
  const valid = quotes.filter((q) => Number.isFinite(q.fundingRate));
  if (valid.length < 2) return null;
  const apr = (q: DerivativesQuote) => fundingApr(q.fundingRate, q.fundingIntervalHours);
  let lo = valid[0]!;
  let hi = valid[0]!;
  for (const q of valid) {
    if (apr(q) < apr(lo)) lo = q;
    if (apr(q) > apr(hi)) hi = q;
  }
  if (lo === hi) return null;
  return {
    base: lo.base,
    longVenue: lo.venue,
    shortVenue: hi.venue,
    apr: apr(hi) - apr(lo),
    capacity: Math.min(lo.openInterest || 0, hi.openInterest || 0),
  };
}
