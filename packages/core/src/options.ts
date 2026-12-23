import type { OptionQuote } from './types.ts';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Parses Deribit names such as `BTC-25DEC26-50000-C`. Expiry is 08:00 UTC. Null for anything else. */
export function parseOptionName(
  name: string,
): { base: string; expiry: number; strike: number; type: 'call' | 'put' } | null {
  const m = /^([A-Z]+)(?:_USDC)?-(\d{1,2})([A-Z]{3})(\d{2})-([\d]+(?:d\d+)?)-([CP])$/.exec(name);
  if (!m) return null;
  const month = MONTHS.indexOf(m[3]!);
  if (month < 0) return null;
  return {
    base: m[1]!,
    expiry: Date.UTC(2000 + Number(m[4]), month, Number(m[2]), 8),
    strike: Number(m[5]!.replace('d', '.')),
    type: m[6] === 'C' ? 'call' : 'put',
  };
}

export interface StrikeRow {
  strike: number;
  callOi: number;
  putOi: number;
}

export function byStrike(quotes: readonly OptionQuote[]): StrikeRow[] {
  const map = new Map<number, StrikeRow>();
  for (const q of quotes) {
    const row = map.get(q.strike) ?? { strike: q.strike, callOi: 0, putOi: 0 };
    if (q.type === 'call') row.callOi += q.openInterest;
    else row.putOi += q.openInterest;
    map.set(q.strike, row);
  }
  return [...map.values()].sort((a, b) => a.strike - b.strike);
}

/**
 * The strike at which expiring options pay their holders the least in total. Scans candidate settlements at
 * each strike, since the payout is piecewise linear and its minimum is always at one of them.
 */
export function maxPain(rows: readonly StrikeRow[]): number | null {
  if (!rows.some((r) => r.callOi > 0 || r.putOi > 0)) return null;
  let best: number | null = null;
  let bestPain = Number.POSITIVE_INFINITY;
  for (const { strike: s } of rows) {
    let pain = 0;
    for (const r of rows) pain += r.callOi * Math.max(0, s - r.strike) + r.putOi * Math.max(0, r.strike - s);
    if (pain < bestPain) {
      bestPain = pain;
      best = s;
    }
  }
  return best;
}

export interface ExpirySummary {
  expiry: number;
  callOi: number;
  putOi: number;
  putCallRatio: number;
  maxPain: number | null;
}

export function byExpiry(quotes: readonly OptionQuote[]): ExpirySummary[] {
  const map = new Map<number, OptionQuote[]>();
  for (const q of quotes) {
    const g = map.get(q.expiry);
    if (g) g.push(q);
    else map.set(q.expiry, [q]);
  }
  return [...map]
    .map(([expiry, qs]) => {
      const rows = byStrike(qs);
      const callOi = rows.reduce((s, r) => s + r.callOi, 0);
      const putOi = rows.reduce((s, r) => s + r.putOi, 0);
      return {
        expiry,
        callOi,
        putOi,
        putCallRatio: callOi ? putOi / callOi : Number.NaN,
        maxPain: maxPain(rows),
      };
    })
    .sort((a, b) => a.expiry - b.expiry);
}
