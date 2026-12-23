// @vitest-environment jsdom
import { summarize } from '@plumb/core';
import { describe, expect, it } from 'vitest';
import { useFirings } from '../src/lib/alerts.ts';
import { fillDemo } from '../src/lib/example.ts';
import { listDocs, removeDoc } from '../src/lib/library.ts';

describe('the content of the demo', () => {
  // Prices are simulated by date, so what fits today has to fit on any other day.
  it.each(['2026-12-23T01:00:00Z', '2027-03-01T12:00:00Z', '2028-02-29T23:59:00Z'])('holds on %s', (day) => {
    const now = Date.parse(day);
    fillDemo(now);

    const [portfolio] = listDocs('portfolio');
    const { transactions } = portfolio!.data;
    expect(transactions.every((t) => t.price > 0 && t.quantity > 0 && t.time < now)).toBe(true);
    const { holdings } = summarize(transactions, () => ({ price: 1, change24h: 0 }));
    expect(holdings.map((h) => h.base).sort()).toEqual(['BTC', 'ETH', 'HYPE', 'LINK', 'SOL']);

    const paper = listDocs('paper')[0]!.data;
    expect(paper.positions.map((p) => p.base)).toEqual(expect.arrayContaining(['BTC', 'ETH']));
    expect(paper.fills.length).toBeGreaterThanOrEqual(10);
    expect(paper.balance).toBeGreaterThan(5_000);

    expect(listDocs('alert')).toHaveLength(4);
    expect(useFirings.getState().items[0]!.text).toMatch(/^XRP price is below \$[\d.]+\. Now \$[\d.]+$/);

    // Whoever comes back finds what they left.
    removeDoc('watchlist', 'favorites');
    fillDemo(now);
    expect(listDocs('watchlist')).toHaveLength(0);

    for (const kind of ['portfolio', 'paper', 'alert'] as const)
      for (const d of listDocs(kind)) removeDoc(kind, d.id);
  });
});
