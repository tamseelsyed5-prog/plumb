import { DAY, type NewsItem } from '@plumb/core';
import { assetOf, CATALOG } from '@plumb/feeds';
import { XMLParser } from 'fast-xml-parser';
import { logger } from '../lib/log.ts';

export interface Feed {
  name: string;
  url: string;
}
export const DEFAULT_FEEDS: readonly Feed[] = [
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { name: 'Decrypt', url: 'https://decrypt.co/feed' },
  { name: 'The Block', url: 'https://www.theblock.co/rss.xml' },
  { name: 'Blockworks', url: 'https://blockworks.co/feed' },
  { name: 'Bitcoin Magazine', url: 'https://bitcoinmagazine.com/feed' },
];
const MAX_AGE_MS = 3 * DAY;
const MAX_ITEMS = 150;
const MAX_BYTES = 3_000_000;

/** `Name|https://address` pairs, separated by commas. */
export const parseFeeds = (text: string): Feed[] =>
  text.split(',').flatMap((part) => {
    const [name, url] = part.split('|').map((s) => s.trim());
    return name && url && URL.canParse(url) ? [{ name, url }] : [];
  });

// Entities are decoded below. Letting a feed define its own is how small files become very large ones.
const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  processEntities: false,
  parseTagValue: false,
  parseAttributeValue: false,
  // Some titles contain markup. Read them as they are and clean them up afterwards.
  stopNodes: ['*.title'],
});
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string): string =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, dec, hex, name) => {
      const code = dec ? Number(dec) : hex ? Number.parseInt(hex, 16) : null;
      if (code !== null) return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

type Node = Record<string, unknown>;
const many = (v: unknown): Node[] => (Array.isArray(v) ? v : v ? [v] : []) as Node[];
const text = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'object' && v ? String((v as Node)['#text'] ?? '') : '';

// ── Which assets a headline is about ───────────────────────────────────

/** Names that are also ordinary words. These assets are recognized by ticker only. */
const WORDS = new Set(
  'compound render flow optimism stacks immutable gas core sonic story maker near origin mask wormhole layerzero ondo quant pump sui sand sei beam aptos celestia worldcoin sky just gate midnight mantle lighter dash flare derive grass stable sentient kite soon fluid plasma gala oasis canton jupiter global_dollar'.split(
    ' ',
  ),
);
const NOT_TICKERS = new Set(
  'AI US UK EU SEC ETF CEO CTO CFO FBI DOJ IPO NFT DAO DEX API FED GDP CPI ONE ALL NEW NOT SOON SENT CC PI OP W S G T'.split(
    ' ',
  ),
);
/** What headlines call an asset besides its name in the catalog. */
const OTHER_NAMES = { Ether: 'ETH', Ripple: 'XRP', Toncoin: 'GRAM', 'Pi Network': 'PI' };
const crypto = CATALOG.filter((c) => c.assetClass === 'crypto');
const TICKERS = new Set(crypto.map((c) => c.base));
const NAMES = [
  ...crypto
    .filter((c) => c.name.length > 3 && !WORDS.has(c.name.toLowerCase().replaceAll(' ', '_')))
    .map((c) => [c.name, c.base] as const),
  ...Object.entries(OTHER_NAMES),
].map(([name, base]) => ({
  base,
  // "Ether.fi" is not Ether.
  pattern: new RegExp(`\\b${name.replace(/[^\w ]/g, '\\$&')}(?:'s)?\\b(?!\\.\\w)`),
}));

export function assetsIn(title: string): string[] {
  const found = new Set<string>();
  // In a headline set in capitals every word looks like a ticker.
  if (title !== title.toUpperCase())
    for (const word of title.match(/\b[A-Z][A-Z\d]{1,9}\b/g) ?? []) {
      const { base } = assetOf(word);
      if (TICKERS.has(base) && !NOT_TICKERS.has(word)) found.add(base);
    }
  for (const n of NAMES) if (n.pattern.test(title)) found.add(n.base);
  // "Ethereum Classic" is not news about Ethereum, nor "Bitcoin Cash" about Bitcoin.
  if (found.has('ETC') && !/Ethereum(?! Classic)|\bETH\b/.test(title)) found.delete('ETH');
  if (found.has('BCH') && !/Bitcoin(?! Cash)|\bBTC\b/.test(title)) found.delete('BTC');
  return [...found].slice(0, 5);
}

// ── Reading ────────────────────────────────────────────────────────────

/** Titles and links from RSS 2.0 or Atom. */
export function parseFeed(source: string, body: string, now = Date.now()): NewsItem[] {
  const doc = xml.parse(body) as Node;
  const rss = (doc.rss as Node | undefined)?.channel as Node | undefined;
  const atom = doc.feed as Node | undefined;
  return many(rss?.item ?? atom?.entry).flatMap((e): NewsItem[] => {
    const link = rss
      ? text(e.link)
      : String(many(e.link).find((l) => (l['@rel'] ?? 'alternate') === 'alternate')?.['@href'] ?? '');
    const url = decode(link);
    const title = decode(text(e.title));
    const time = Date.parse(text(e.pubDate ?? e.published ?? e.updated));
    // Feeds sometimes carry times in the future.
    if (!title || !/^https?:\/\//.test(url) || !URL.canParse(url) || !Number.isFinite(time)) return [];
    if (now - time > MAX_AGE_MS || time - now > DAY) return [];
    return [
      { id: url, title: title.slice(0, 240), url, source, time: Math.min(time, now), bases: assetsIn(title) },
    ];
  });
}

async function read(feed: Feed): Promise<NewsItem[]> {
  const res = await fetch(feed.url, {
    headers: {
      accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
      'user-agent': 'Plumb feed reader',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  const body = await res.text();
  if (body.length > MAX_BYTES) throw new Error('is too large');
  return parseFeed(feed.name, body);
}

/** Newest first. A feed that cannot be read is skipped; only when none can is that a failure. */
export async function loadNews(feeds: readonly Feed[]): Promise<NewsItem[]> {
  const sets = await Promise.allSettled(feeds.map(read));
  const failed = sets.flatMap((s, i) =>
    s.status === 'rejected' ? [`${feeds[i]!.name}: ${s.reason?.message}`] : [],
  );
  if (failed.length) logger.warn('Some news feeds could not be read', { feeds: failed });
  if (failed.length === feeds.length) throw new Error('No news feed could be read');
  const seen = new Set<string>();
  return sets
    .flatMap((s) => (s.status === 'fulfilled' ? s.value : []))
    .sort((a, b) => b.time - a.time)
    .filter((n) => !seen.has(n.id) && seen.add(n.id))
    .slice(0, MAX_ITEMS);
}
