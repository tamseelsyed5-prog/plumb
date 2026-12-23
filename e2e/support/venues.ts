import { DAY, HOUR, type MarketKind, type Timeframe, timeframeMs, type VenueId } from '@plumb/core';
import { coinGeckoId } from '@plumb/feeds';
import type { SimAsset, SimMarket } from '@plumb/feeds/sim';

/** A stand-in for one company's servers: what they answer, and what they send over sockets. */
export interface Speaker {
  hosts: readonly string[];
  answer(q: Question): unknown;
  /** Reads a frame a browser sent. */
  hear?(host: string, frame: Json): { add?: string[]; drop?: string[]; reply?: unknown[] };
  /** What a topic has to say now. Called ten times a second. */
  say?(host: string, topic: string, beat: number, now: number): unknown[];
}
export interface Question {
  host: string;
  path: string;
  query: URLSearchParams;
  body: Json;
  now: number;
}
// biome-ignore lint/suspicious/noExplicitAny: whatever the app sends, as an exchange would receive it.
type Json = any;

const text = (n: number): string => String(Number(n.toPrecision(10)));
/** The cheapest coins trade by the thousand. */
const lot = (a: SimAsset): number => (a.a.price < 0.001 ? 1_000 : 1);
const price = (a: SimAsset, p: number): string => text(p * lot(a));
const size = (a: SimAsset, s: number): string => text(s / lot(a));

type Side = Map<string, string>;
const changes = (old: Side, now: Side): [string, string][] => [
  ...[...now].filter(([p, s]) => old.get(p) !== s),
  ...[...old.keys()].filter((p) => !now.has(p)).map((p): [string, string] => [p, '0']),
];

/** An order book that knows what changed since it was last looked at. */
class Book {
  seq = 1_000;
  bids: Side = new Map();
  asks: Side = new Map();
  private at = 0;
  private last: {
    from: number;
    to: number;
    before: number;
    bids: [string, string][];
    asks: [string, string][];
  } | null = null;
  private readonly venue: VenueId;
  private readonly kind: MarketKind;
  private readonly asset: SimAsset;

  constructor(venue: VenueId, kind: MarketKind, asset: SimAsset) {
    this.venue = venue;
    this.kind = kind;
    this.asset = asset;
    this.advance(Date.now());
  }

  advance(now: number) {
    // Everyone who asks at the same moment gets the same answer.
    if (now === this.at) return this.last;
    this.at = now;
    const a = this.asset;
    const next = a.book([this.venue], this.kind, now, a.tick, 150);
    const read = (side: typeof next.bids): Side => new Map(side.map(([p, s]) => [price(a, p), size(a, s)]));
    const [bids, asks] = [read(next.bids), read(next.asks)];
    const [b, k] = [changes(this.bids, bids), changes(this.asks, asks)];
    this.bids = bids;
    this.asks = asks;
    const before = this.seq;
    this.seq += b.length + k.length;
    this.last = this.seq > before ? { from: before + 1, to: this.seq, before, bids: b, asks: k } : null;
    return this.last;
  }
}

class Books {
  private readonly all = new Map<string, Book>();
  get(venue: VenueId, kind: MarketKind, asset: SimAsset): Book {
    const key = `${venue}:${kind}:${asset.base}`;
    const book = this.all.get(key) ?? new Book(venue, kind, asset);
    this.all.set(key, book);
    return book;
  }
}

/** Trades come in quarter-second slots. This is true once for each. */
const newSlot = (now: number): number | null => {
  const slot = Math.floor(now / 250);
  return Math.floor((now - 100) / 250) === slot ? null : slot;
};

// ── Binance ──────────────────────────────────────────────────────────────

export function binance(market: SimMarket): Speaker {
  const symbolOf = (a: SimAsset): string => `${lot(a) > 1 ? lot(a) : ''}${a.base}USDT`;
  const bySymbol = new Map(market.assets.map((a) => [symbolOf(a), a]));
  const books = new Books();
  let heard = Date.now();
  const listed = (kind: MarketKind) =>
    market.assets.filter((a) => (kind === 'perp' ? a.venues : a.spotVenues).includes('binance'));
  const mine = <T>(series: { venue: string; points: T[] }[]): T[] =>
    series.find((s) => s.venue === 'binance')?.points ?? [];

  function answer({ host, path, query, now }: Question): unknown {
    const kind: MarketKind = host.startsWith('fapi') ? 'perp' : 'spot';
    const symbol = query.get('symbol') ?? '';
    const asset = bySymbol.get(symbol);
    const limit = Number(query.get('limit') ?? 500);
    const step = timeframeMs((query.get('period') ?? '1h') as Timeframe);
    switch (path.replace(/^\/f?api\/v\d\//, '')) {
      case 'exchangeInfo':
        return {
          symbols: listed(kind).map((a) => ({
            symbol: symbolOf(a),
            status: 'TRADING',
            contractType: kind === 'perp' ? 'PERPETUAL' : undefined,
            baseAsset: symbolOf(a).slice(0, -4),
            quoteAsset: 'USDT',
            filters: [{ filterType: 'PRICE_FILTER', tickSize: text(a.tick * lot(a)) }],
          })),
        };
      case 'klines': {
        if (!asset) return undefined;
        const tf = query.get('interval') as Timeframe;
        const to = Number(query.get('endTime')) || now;
        return market.bars({ venue: 'binance', kind, base: asset.base }, tf, { to, limit }, now).map((b) => {
          const taker = b.takerBuyVolume ?? 0;
          return [
            b.time,
            ...[b.open, b.high, b.low, b.close].map((p) => price(asset, p)),
            size(asset, b.volume),
            b.time + timeframeMs(tf) - 1,
            text(b.volume * b.close),
            100,
            size(asset, taker),
            text(taker * b.close),
            '0',
          ];
        });
      }
      case 'ticker/24hr':
        return listed(kind).map((a) => {
          const t = a.ticker(now);
          return {
            symbol: symbolOf(a),
            lastPrice: price(a, a.venuePrice('binance', kind, now)),
            priceChangePercent: text(t.change24h * 100),
            highPrice: price(a, t.high24h),
            lowPrice: price(a, t.low24h),
            quoteVolume: text(t.volume24h),
            closeTime: now,
          };
        });
      case 'depth': {
        if (!asset) return undefined;
        const book = books.get('binance', kind, asset);
        return { lastUpdateId: book.seq, bids: [...book.bids], asks: [...book.asks] };
      }
      case 'fundingInfo':
        return [];
      case 'premiumIndex':
        return listed('perp').map((a) => {
          const d = a.derivatives(now).find((x) => x.venue === 'binance')!;
          return {
            symbol: symbolOf(a),
            markPrice: price(a, d.markPrice),
            indexPrice: price(a, d.indexPrice ?? d.markPrice),
            lastFundingRate: text(d.fundingRate),
            nextFundingTime: d.nextFundingTime,
            time: now,
          };
        });
      case 'openInterest':
        return (
          asset && {
            symbol,
            openInterest: size(asset, asset.openInterest('binance', now) / asset.price(now)),
          }
        );
      case 'fundingRate': {
        if (!asset) return undefined;
        const days = Math.round((now - Number(query.get('startTime'))) / DAY);
        return mine(market.fundingHistory(asset.base, days, now)).map((p) => ({
          symbol,
          fundingTime: p.time,
          fundingRate: text(p.value),
        }));
      }
      case '/futures/data/openInterestHist':
        return (
          asset &&
          mine(market.openInterestHistory(asset.base, step, limit, now)).map((p) => ({
            symbol,
            sumOpenInterestValue: text(p.value),
            timestamp: p.time,
          }))
        );
      case '/futures/data/globalLongShortAccountRatio':
        return (
          asset &&
          mine(market.longShortHistory(asset.base, step, limit, now)).map((p) => ({
            symbol,
            longAccount: text(p.long),
            timestamp: p.time,
          }))
        );
    }
  }

  function say(host: string, topic: string, beat: number, now: number): unknown[] {
    const kind: MarketKind = host.startsWith('fstream') ? 'perp' : 'spot';
    if (topic === '!forceOrder@arr') {
      if (beat % 10) return [];
      const items = market.liquidations(heard, now).filter((l) => l.venue === 'binance');
      heard = now;
      return items.map((l) => {
        const a = market.asset(l.base)!;
        const o = {
          s: symbolOf(a),
          S: l.side === 'long' ? 'SELL' : 'BUY',
          q: size(a, l.notional / l.price),
          p: price(a, l.price),
          ap: price(a, l.price),
          T: l.time,
        };
        return { e: 'forceOrder', E: now, o };
      });
    }
    if (topic === '!miniTicker@arr') {
      if (beat % 10) return [];
      return [
        listed(kind).map((a) => {
          const t = a.ticker(now);
          const last = a.venuePrice('binance', kind, now);
          return {
            e: '24hrMiniTicker',
            E: now,
            s: symbolOf(a),
            c: price(a, last),
            o: price(a, last / (1 + t.change24h)),
            h: price(a, t.high24h),
            l: price(a, t.low24h),
            q: text(t.volume24h),
          };
        }),
      ];
    }
    const [name = '', type = ''] = topic.split('@');
    const s = name.toUpperCase();
    const asset = bySymbol.get(s);
    if (!asset) return [];
    if (type === 'depth') {
      const u = books.get('binance', kind, asset).advance(now);
      return u
        ? [{ e: 'depthUpdate', E: now, T: now, s, U: u.from, u: u.to, pu: u.before, b: u.bids, a: u.asks }]
        : [];
    }
    if (type === 'aggTrade') {
      const slot = newSlot(now);
      if (slot === null) return [];
      return asset.trades('binance', kind, slot).map((t, i) => ({
        e: 'aggTrade',
        E: now,
        s,
        a: slot * 10 + i,
        p: price(asset, t.price),
        q: size(asset, t.size),
        T: t.time,
        m: t.side === 'sell',
      }));
    }
    if (type.startsWith('kline_') && beat % 3 === 0) {
      const tf = type.slice(6) as Timeframe;
      const [b] = market.bars({ venue: 'binance', kind, base: asset.base }, tf, { limit: 1 }, now);
      if (!b) return [];
      const [o, h, l, c] = [b.open, b.high, b.low, b.close].map((p) => price(asset, p));
      const k = {
        t: b.time,
        s,
        i: tf,
        o,
        h,
        l,
        c,
        v: size(asset, b.volume),
        V: size(asset, b.takerBuyVolume ?? 0),
      };
      return [{ e: 'kline', E: now, s, k }];
    }
    return [];
  }

  return {
    hosts: [
      'fapi.binance.com',
      'api.binance.com',
      'data-api.binance.vision',
      'fstream.binance.com',
      'data-stream.binance.vision',
    ],
    answer,
    hear: (_, { method, params = [], id }) => ({
      add: method === 'SUBSCRIBE' ? params : [],
      drop: method === 'UNSUBSCRIBE' ? params : [],
      reply: [{ result: null, id }],
    }),
    say,
  };
}

// ── Coinbase ─────────────────────────────────────────────────────────────

export function coinbase(market: SimMarket): Speaker {
  const listed = market.assets.filter((a) => a.spotVenues.includes('coinbase'));
  const byProduct = new Map(listed.map((a) => [`${a.base}-USD`, a]));
  const books = new Books();
  return {
    hosts: ['api.exchange.coinbase.com', 'ws-feed.exchange.coinbase.com'],
    answer({ path, query, now }) {
      if (path === '/products')
        return [...byProduct].map(([id, a]) => ({
          id,
          base_currency: a.base,
          quote_currency: 'USD',
          quote_increment: text(a.tick),
          status: 'online',
          trading_disabled: false,
        }));
      const asset = byProduct.get(path.split('/')[2] ?? '');
      if (!asset || !path.endsWith('/candles')) return undefined;
      const tf = ({ 60: '1m', 300: '5m', 900: '15m', 3600: '1h', 21600: '6h', 86400: '1d' } as const)[
        query.get('granularity') ?? ''
      ] as Timeframe | undefined;
      if (!tf) return undefined;
      const [from, to] = [Date.parse(query.get('start') ?? ''), Date.parse(query.get('end') ?? '')];
      // Plain market prices without any lot size, newest first.
      return market
        .bars({ venue: 'coinbase', kind: 'spot', base: asset.base }, tf, { from, to }, now)
        .map((b) => [b.time / 1000, b.low, b.high, b.open, b.close, b.volume])
        .reverse();
    },
    hear(_, { type, channels }) {
      const topics = (channels as { name: string; product_ids: string[] }[]).flatMap((c) =>
        c.product_ids.map((p) => `${c.name}|${p}`),
      );
      if (type !== 'subscribe') return { drop: topics };
      const snapshots = topics.flatMap((t) => {
        const [name, product_id = ''] = t.split('|');
        const asset = byProduct.get(product_id);
        if (name !== 'level2_batch' || !asset) return [];
        const book = books.get('coinbase', 'spot', asset);
        return [{ type: 'snapshot', product_id, bids: [...book.bids], asks: [...book.asks] }];
      });
      return { add: topics, reply: [{ type: 'subscriptions', channels }, ...snapshots] };
    },
    say(_, topic, beat, now) {
      const [name, product_id = ''] = topic.split('|');
      const asset = byProduct.get(product_id);
      const time = new Date(now).toISOString();
      if (!asset) return [];
      if (name === 'heartbeat')
        return beat % 10 ? [] : [{ type: 'heartbeat', product_id, sequence: beat, time }];
      if (name === 'level2_batch') {
        const u = books.get('coinbase', 'spot', asset).advance(now);
        if (!u) return [];
        const named = (side: string, rows: [string, string][]) => rows.map(([p, s]) => [side, p, s]);
        const all = [...named('buy', u.bids), ...named('sell', u.asks)];
        return [{ type: 'l2update', product_id, time, changes: all }];
      }
      const slot = newSlot(now);
      if (name !== 'matches' || slot === null) return [];
      return asset.trades('coinbase', 'spot', slot).map((t, i) => ({
        type: 'match',
        trade_id: slot * 10 + i,
        product_id,
        // The side of the order that was waiting, so the opposite of who acted.
        side: t.side === 'buy' ? 'sell' : 'buy',
        price: price(asset, t.price),
        size: size(asset, t.size),
        time: new Date(t.time).toISOString(),
      }));
    },
  };
}

// ── Hyperliquid ──────────────────────────────────────────────────────────

export function hyperliquid(market: SimMarket): Speaker {
  const listed = market.assets.filter((a) => a.venues.includes('hyperliquid'));
  const coinOf = (a: SimAsset): string => `${lot(a) > 1 ? 'k' : ''}${a.base}`;
  const byCoin = new Map(listed.map((a) => [coinOf(a), a]));
  /** Prices have five significant digits at most. */
  const magnitude = (a: SimAsset) => Math.floor(Math.log10(a.a.price * lot(a)));
  const tick = (a: SimAsset) => Math.min(1, 10 ** (magnitude(a) - 4)) / lot(a);
  const szDecimals = (a: SimAsset) => Math.max(0, Math.min(5, magnitude(a) + 2));
  const candle = (
    a: SimAsset,
    tf: Timeframe,
    range: { from?: number; to?: number; limit?: number },
    now: number,
  ) =>
    market.bars({ venue: 'hyperliquid', kind: 'perp', base: a.base }, tf, range, now).map((b) => {
      const [o, h, l, c] = [b.open, b.high, b.low, b.close].map((p) => price(a, p));
      const T = b.time + timeframeMs(tf) - 1;
      return { t: b.time, T, s: coinOf(a), i: tf, o, h, l, c, v: size(a, b.volume), n: 100 };
    });
  return {
    hosts: ['api.hyperliquid.xyz'],
    answer({ path, body, now }) {
      if (path !== '/info') return undefined;
      if (body?.type === 'metaAndAssetCtxs')
        return [
          { universe: listed.map((a) => ({ name: coinOf(a), szDecimals: szDecimals(a), maxLeverage: 20 })) },
          listed.map((a) => {
            const d = a.derivatives(now).find((x) => x.venue === 'hyperliquid')!;
            return {
              funding: text(d.fundingRate),
              openInterest: size(a, d.openInterest / d.markPrice),
              prevDayPx: price(a, d.markPrice / (1 + d.change24h)),
              dayNtlVlm: text(d.volume24h),
              markPx: price(a, d.markPrice),
              oraclePx: price(a, d.indexPrice ?? d.markPrice),
            };
          }),
        ];
      const asset = byCoin.get(body?.coin ?? body?.req?.coin);
      if (!asset) return undefined;
      if (body.type === 'candleSnapshot')
        return candle(asset, body.req.interval, { from: body.req.startTime, to: body.req.endTime }, now);
      if (body.type === 'fundingHistory') {
        const first = Math.ceil(body.startTime / HOUR) * HOUR;
        const hours = Math.max(0, Math.min(500, Math.floor((now - first) / HOUR) + 1));
        return Array.from({ length: hours }, (_, i) => ({
          coin: body.coin,
          fundingRate: text(asset.funding('hyperliquid', first + i * HOUR) / 8),
          time: first + i * HOUR + 12,
        }));
      }
    },
    hear(_, { method, subscription: s }) {
      if (method === 'ping') return { reply: [{ channel: 'pong' }] };
      const topic = [s.type, s.coin, s.interval].filter(Boolean).join(':');
      const reply = [{ channel: 'subscriptionResponse', data: { method, subscription: s } }];
      return method === 'subscribe' ? { add: [topic], reply } : { drop: [topic], reply };
    },
    say(_, topic, beat, now) {
      const [type, coin = '', tf] = topic.split(':');
      const asset = byCoin.get(coin);
      if (!asset) return [];
      if (type === 'l2Book') {
        if (beat % 5) return [];
        const b = asset.book(['hyperliquid'], 'perp', now, tick(asset), 20);
        const rows = (side: typeof b.bids) =>
          side.map(([p, s]) => ({ px: price(asset, p), sz: size(asset, s), n: 1 }));
        return [{ channel: 'l2Book', data: { coin, time: now, levels: [rows(b.bids), rows(b.asks)] } }];
      }
      if (type === 'candle') {
        if (beat % 3) return [];
        return candle(asset, tf as Timeframe, { limit: 1 }, now).map((data) => ({ channel: 'candle', data }));
      }
      const slot = newSlot(now);
      if (type !== 'trades' || slot === null) return [];
      const data = asset.trades('hyperliquid', 'perp', slot).map((t, i) => ({
        coin,
        side: t.side === 'buy' ? 'B' : 'A',
        px: price(asset, t.price),
        sz: size(asset, t.size),
        time: t.time,
        tid: slot * 10 + i,
      }));
      return data.length ? [{ channel: 'trades', data }] : [];
    },
  };
}

// ── Everything that is not an exchange ───────────────────────────────────

export function coinGecko(market: SimMarket): Speaker {
  const percent = (v: number | null) => (v === null ? null : v * 100);
  return {
    hosts: ['api.coingecko.com'],
    answer({ path, query, now }) {
      if (path.endsWith('/global')) {
        const g = market.global(now);
        return {
          data: {
            active_cryptocurrencies: g.activeAssets,
            total_market_cap: { usd: g.marketCap },
            total_volume: { usd: g.volume24h },
            market_cap_percentage: { btc: g.btcDominance * 100, eth: g.ethDominance * 100 },
            market_cap_change_percentage_24h_usd: g.marketCapChange24h * 100,
            updated_at: Math.floor(now / 1000),
          },
        };
      }
      if (!path.endsWith('/coins/markets')) return undefined;
      const only = query.get('ids')?.split(',');
      return market
        .universe(now)
        .filter(
          (a) =>
            a.assetClass === 'crypto' &&
            a.marketCap !== null &&
            (only?.includes(coinGeckoId(a.base) ?? '') ?? true),
        )
        .map((a) => ({
          id: coinGeckoId(a.base),
          symbol: a.base.toLowerCase(),
          name: a.name,
          current_price: a.price,
          market_cap: a.marketCap,
          market_cap_rank: a.rank,
          fully_diluted_valuation: a.fullyDilutedValue,
          total_volume: a.volume24h,
          circulating_supply: a.circulatingSupply,
          total_supply: a.totalSupply,
          max_supply: a.maxSupply,
          price_change_percentage_1h_in_currency: percent(a.change1h),
          price_change_percentage_24h_in_currency: percent(a.change24h),
          price_change_percentage_7d_in_currency: percent(a.change7d),
          price_change_percentage_30d_in_currency: percent(a.change30d),
          price_change_percentage_1y_in_currency: percent(a.change1y),
          ath: a.allTimeHigh,
          ath_date: a.allTimeHighTime === null ? null : new Date(a.allTimeHighTime).toISOString(),
          // Hourly there, every third hour here.
          sparkline_in_7d: { price: a.sparkline.flatMap((v) => [v, v, v]) },
        }));
    },
  };
}

export const fearGreed = (market: SimMarket): Speaker => ({
  hosts: ['api.alternative.me'],
  answer: ({ query, now }) => ({
    data: market
      .fearGreed(Number(query.get('limit') ?? 1), now)
      .map((p) => ({ value: String(p.value), timestamp: String(p.time / 1000) }))
      .reverse(),
  }),
});

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const expiryName = (t: number): string => {
  const d = new Date(t);
  return `${d.getUTCDate()}${MONTHS[d.getUTCMonth()]}${String(d.getUTCFullYear()).slice(2)}`;
};

export const deribit = (market: SimMarket): Speaker => ({
  hosts: ['www.deribit.com'],
  answer({ query, now }) {
    const base = query.get('currency') ?? '';
    return {
      result: market.options(base, now).map((o) => ({
        instrument_name: `${base}-${expiryName(o.expiry)}-${o.strike}-${o.type === 'call' ? 'C' : 'P'}`,
        open_interest: o.openInterest,
        volume: o.volume24h,
        mark_iv: o.markIv,
      })),
    };
  },
});
