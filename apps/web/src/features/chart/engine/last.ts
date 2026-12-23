/** The latest price of each market on a chart. It can differ slightly from the asset's main market. */
const prices = new Map<string, number>();
const watchers = new Map<string, Set<(price: number) => void>>();

export const lastPrice = (key: string): number | undefined => prices.get(key);

export function setLastPrice(key: string, price: number): void {
  if (prices.get(key) === price) return;
  prices.set(key, price);
  for (const w of watchers.get(key) ?? []) w(price);
}

export function watchLastPrice(key: string, cb: (price: number) => void): () => void {
  const set = watchers.get(key) ?? new Set();
  watchers.set(key, set.add(cb));
  return () => {
    set.delete(cb);
    if (!set.size && watchers.get(key) === set) watchers.delete(key);
  };
}

/** Simulated and real prices never stand in for each other. */
export const forgetLastPrices = (): void => prices.clear();
