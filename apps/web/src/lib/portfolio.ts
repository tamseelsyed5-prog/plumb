import { DAY, type Doc, HOUR, summarize, type Transaction } from '@plumb/core';
import { useCallback } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { api } from './feed.ts';
import { newId, putDoc, restoreDoc, useDocs } from './library.ts';
import { useUniverse } from './market.ts';
import { jsonStorage } from './storage.ts';
import { ticks } from './ticks.ts';
import { toast } from './toast.ts';

export type PortfolioDoc = Doc<'portfolio'>;

/** Which portfolio is on screen. It belongs to the device, so it is not part of the synced documents. */
const useChoice = create<{ id: string | null }>()(
  persist(() => ({ id: null as string | null }), { name: 'plumb.portfolio', storage: jsonStorage() }),
);
export function choosePortfolio(id: string): void {
  useChoice.setState({ id });
}

export function usePortfolio(): { docs: PortfolioDoc[]; doc: PortfolioDoc | undefined } {
  const docs = useDocs('portfolio');
  const id = useChoice((s) => s.id);
  return { docs, doc: docs.find((d) => d.id === id) ?? docs[0] };
}

export function createPortfolio(name: string, transactions: Transaction[] = []): string {
  const id = newId();
  putDoc('portfolio', id, { name, transactions });
  choosePortfolio(id);
  return id;
}

/** Adds to a portfolio, making the first one when there is none. */
export function addTransactions(doc: PortfolioDoc | undefined, items: readonly Transaction[]): void {
  if (doc) putDoc('portfolio', doc.id, { ...doc.data, transactions: [...doc.data.transactions, ...items] });
  else createPortfolio('My portfolio', [...items]);
}

export const replaceTransaction = (doc: PortfolioDoc, tx: Transaction): void =>
  putDoc('portfolio', doc.id, {
    ...doc.data,
    transactions: doc.data.transactions.map((t) => (t.id === tx.id ? tx : t)),
  });

export function deleteTransaction(doc: PortfolioDoc, id: string): void {
  putDoc('portfolio', doc.id, {
    ...doc.data,
    transactions: doc.data.transactions.filter((t) => t.id !== id),
  });
  toast('Transaction deleted', { action: { label: 'Undo', run: () => restoreDoc(doc) } });
}

/** The latest price of an asset: live where it streams, otherwise from the ranking. */
export function useQuote() {
  const universe = useUniverse().data?.data;
  return useCallback(
    (base: string): { price: number; change24h: number } | null => {
      const t = ticks.get(base);
      if (t) return t;
      const a = universe?.find((x) => x.base === base);
      return a?.price ? { price: a.price, change24h: a.change24h ?? 0 } : null;
    },
    [universe],
  );
}

/** What someone owns of one asset, in the portfolio last on screen. */
export function useHolding(base: string) {
  const { doc } = usePortfolio();
  const quote = useQuote();
  const own = doc?.data.transactions.filter((t) => t.base === base);
  if (!doc || !own?.length) return null;
  const holding = summarize(own, quote).holdings[0];
  return holding?.quantity ? { ...holding, portfolio: doc.data.name } : null;
}

const EXAMPLE = [
  { base: 'BTC', type: 'buy', quantity: 0.15, daysAgo: 300 },
  { base: 'ETH', type: 'buy', quantity: 2.5, daysAgo: 210 },
  { base: 'SOL', type: 'buy', quantity: 40, daysAgo: 160 },
  { base: 'BTC', type: 'buy', quantity: 0.05, daysAgo: 120 },
  { base: 'LINK', type: 'buy', quantity: 120, daysAgo: 60 },
  { base: 'BTC', type: 'sell', quantity: 0.04, daysAgo: 20 },
] as const;

/** A made-up portfolio at the market's own past prices, to look around with. */
export async function addExample(keyOf: (base: string) => string | undefined): Promise<void> {
  const bases = [...new Set(EXAMPLE.map((e) => e.base))];
  const bars = new Map(
    await Promise.all(
      bases.map(async (base) => {
        const key = keyOf(base);
        return [base, key ? await api.bars({ key, tf: '1d', range: { limit: 320 } }) : []] as const;
      }),
    ),
  );
  const items = EXAMPLE.flatMap((e): Transaction[] => {
    const time = Math.floor(Date.now() / DAY - e.daysAgo) * DAY + 12 * HOUR;
    const bar = bars.get(e.base)?.findLast((b) => b.time <= time);
    if (!bar) return [];
    const price = Number(((bar.open + bar.close) / 2).toPrecision(6));
    return [
      {
        id: newId(),
        base: e.base,
        type: e.type,
        quantity: e.quantity,
        price,
        fee: Number((e.quantity * price * 0.001).toFixed(2)),
        time,
      },
    ];
  });
  if (!items.length) throw new Error('No past prices are available right now.');
  createPortfolio('Example', items);
}
