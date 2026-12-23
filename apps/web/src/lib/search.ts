import type { AssetProfile } from '@plumb/core';

/** Best matches first: exact ticker, ticker prefix, name prefix, a later word in the name, then anywhere. */
export function searchAssets<T extends Pick<AssetProfile, 'base' | 'name' | 'rank'>>(
  all: readonly T[],
  query: string,
  limit: number,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const score = (a: T): number => {
    const base = a.base.toLowerCase();
    const name = a.name.toLowerCase();
    if (base === q) return 0;
    if (base.startsWith(q)) return 1;
    if (name.startsWith(q)) return 2;
    if (name.includes(` ${q}`)) return 3;
    return base.includes(q) || name.includes(q) ? 4 : 9;
  };
  return all
    .map((a) => ({ a, s: score(a) }))
    .filter((x) => x.s < 9)
    .sort((x, y) => x.s - y.s || (x.a.rank ?? 1e6) - (y.a.rank ?? 1e6))
    .slice(0, limit)
    .map((x) => x.a);
}
