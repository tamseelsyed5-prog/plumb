import {
  type Bar,
  barOpen,
  bookStats,
  type DerivativesQuote,
  formatFunding,
  formatPrice,
  formatUsd,
  fundingPer8h,
  HOUR,
  type Instrument,
  type MarketKind,
  nextBarOpen,
  TIMEFRAMES,
  type Timeframe,
  type TimeValue,
  VENUE_NAMES,
  VENUES,
  type VenueId,
} from '@plumb/core';
import { createAdapters, FeedError, LiveSource, type VenueAdapter } from '@plumb/feeds';
// The sources without a price stream are not part of the package's surface, because the app reaches them through LiveSource.
import { coinGeckoGlobal, coinGeckoMarkets } from '../packages/feeds/src/sources/coingecko.ts';
import { deribitOptions } from '../packages/feeds/src/sources/deribit.ts';
import { fearGreedIndex } from '../packages/feeds/src/sources/feargreed.ts';

/**
 * Asks the real exchanges everything the app asks them, and checks whether the answers make sense: candles
 * without gaps, books that do not cross, the same coin at the same price everywhere. The other tests use
 * recorded messages, so they cannot notice when an exchange changes something.
 *
 *   pnpm check:live
 *
 * Exchanges decide by country who gets an answer. Run it where the app will run.
 */
const LISTEN_MS = Number(process.env.LISTEN_MS ?? 20_000);

class Wrong extends Error {}
function must(fine: boolean, otherwise: string): asserts fine {
  if (!fine) throw new Wrong(otherwise);
}
const near = (a: number, b: number, share: number) => Math.abs(a / b - 1) <= share;
/** "3 stock, 2 crypto" */
const tally = (words: string[]) =>
  [...new Set(words)].map((w) => `${words.filter((x) => x === w).length} ${w}`).join(', ');
const day = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');

let wrong = 0;
let silent = 0;
/** One heading and what was found below it. Groups run side by side, so each prints when it is complete. */
class Group {
  private readonly lines: string[] = [];
  private readonly name: string;
  constructor(name: string) {
    this.name = name;
  }
  async check(what: string, job: () => Promise<string> | string): Promise<boolean> {
    try {
      this.lines.push(`  ok     ${what}: ${await job()}`);
      return true;
    } catch (e) {
      const closed = e instanceof FeedError && e.kind === 'blocked';
      if (closed) silent++;
      else wrong++;
      this.lines.push(`  ${closed ? 'closed' : 'WRONG '} ${what}: ${e instanceof Error ? e.message : e}`);
      return false;
    }
  }
  print(): void {
    console.log(`\n${this.name}\n${this.lines.join('\n')}`);
  }
}

/**
 * Candles as a chart needs them: in line with the clock, none missing, up to the present. An exchange that was
 * down has none for that time, so a gap only counts when the exchange fills it on a second question.
 */
async function checkBars(
  a: VenueAdapter,
  inst: Instrument,
  bars: Bar[],
  tf: Timeframe,
  until = Date.now(),
): Promise<string> {
  must(bars.length > 0, 'no candles');
  const pauses: string[] = [];
  for (const [i, b] of bars.entries()) {
    must(b.time === barOpen(b.time, tf), `${day(b.time)} is not where a candle starts`);
    must(b.high >= Math.max(b.open, b.close), `the high at ${day(b.time)} is below the candle's body`);
    must(b.low <= Math.min(b.open, b.close) && b.low > 0, `the low at ${day(b.time)} is above the body`);
    must(Number.isFinite(b.volume) && b.volume >= 0, `no volume at ${day(b.time)}`);
    const next = bars[i + 1];
    const from = nextBarOpen(b.time, tf);
    if (!next || next.time === from) continue;
    const between = await a.bars(inst, tf, { from, to: next.time - 1 });
    must(!between.length, `${between.length} candles left out after ${day(b.time)}`);
    pauses.push(`${day(from)} to ${day(next.time)}`);
  }
  // A quiet market can take a moment to start its next candle, and not all servers of an exchange know it at once.
  const present = barOpen(until - 15_000, tf);
  let last = bars.at(-1)!.time;
  for (let tries = 3; tries && last < present && nextBarOpen(last, tf) === present; tries--) {
    await new Promise((r) => setTimeout(r, 2_000));
    last = (await a.bars(inst, tf, { limit: 1 })).at(-1)!.time;
  }
  must(last >= present, `ends at ${day(last)}, not at ${day(until)}`);
  return pauses.join(', ');
}

function checkSeries(points: TimeValue[], least: number): void {
  must(points.length >= least, `${points.length} points instead of at least ${least}`);
  must(
    points.every((p, i) => i === 0 || p.time > points[i - 1]!.time),
    'not in the order of time',
  );
  must(
    points.every((p) => Number.isFinite(p.value)),
    'holds something that is not a number',
  );
}

const adapters = createAdapters();
const listed = new Map<VenueId, Instrument[]>();
const quotes: DerivativesQuote[] = [];
/** The last price of every market that was seen, to compare the exchanges with one another. */
const prices = new Map<string, Map<VenueId, number>>();
const note = (base: string, kind: MarketKind, venue: VenueId, price: number) => {
  const key = `${kind}:${base}`;
  prices.set(key, (prices.get(key) ?? new Map()).set(venue, price));
};

async function exchange(id: VenueId): Promise<void> {
  const g = new Group(VENUE_NAMES[id]);
  const a = adapters[id];
  await g.check('Markets', async () => {
    const list = await a.instruments();
    listed.set(id, list);
    must(new Set(list.map((i) => i.key)).size === list.length, 'some are listed twice');
    const bad = list.filter((i) => !(i.tickSize > 0 && i.contractSize > 0 && i.multiplier > 0));
    must(!bad.length, `without a price step or size: ${bad.map((i) => i.symbol).join(', ')}`);
    const count = (k: MarketKind) => list.filter((i) => i.kind === k).length;
    must(
      list.some((i) => i.base === 'BTC'),
      'BTC is missing',
    );
    const only =
      count('spot') && count('perp')
        ? ''
        : ` only (${id === 'binance' ? 'the other half is closed from here' : 'as intended'})`;
    const kinds = tally(list.map((i) => i.assetClass ?? 'crypto'));
    return `${count('perp')} perpetuals, ${count('spot')} spot${only}: ${kinds}`;
  });
  const list = listed.get(id);
  if (!list) return g.print();

  for (const kind of ['perp', 'spot'] as const) {
    const btc = list.find((i) => i.base === 'BTC' && i.kind === kind);
    if (!btc) continue;
    const name = kind === 'perp' ? 'perpetual' : 'spot';
    await g.check(`BTC ${name}, every timeframe`, async () => {
      const problems: string[] = [];
      const sets = await Promise.all(
        TIMEFRAMES.map(async (tf) => {
          const bars = await a.bars(btc, tf, { limit: 300 });
          const pauses = await checkBars(a, btc, bars, tf).catch((e: Error) => {
            problems.push(`${tf}: ${e.message}`);
            return '';
          });
          return { tf, bars, pauses };
        }),
      );
      must(!problems.length, problems.join('; '));
      const short = sets.filter((s) => s.bars.length < 300).map((s) => `${s.tf} has ${s.bars.length}`);
      const last = sets.map((s) => s.bars.at(-1)!.close);
      must(near(Math.max(...last), Math.min(...last), 0.005), 'the timeframes end at different prices');
      const paused = sets.find((s) => s.pauses);
      return [
        `${sets.length} timeframes are complete`,
        ...short,
        ...(paused ? [`the exchange itself has nothing for ${paused.pauses}`] : []),
      ].join(', ');
    });
    await g.check(`BTC ${name}, a longer history`, async () => {
      const bars = await a.bars(btc, '1h', { limit: 2_500 });
      const pauses = await checkBars(a, btc, bars, '1h');
      must(bars.length > 2_490, `${bars.length} candles instead of 2,500`);
      return `${bars.length} hours since ${day(bars[0]!.time)}${pauses && `, the exchange itself has nothing for ${pauses}`}`;
    });
    await g.check(`BTC ${name}, a stretch of the past`, async () => {
      const to = barOpen(Date.now() - 60 * 24 * HOUR, '1h');
      const from = to - 700 * HOUR;
      const bars = await a.bars(btc, '1h', { from, to });
      await checkBars(a, btc, bars, '1h', to);
      must(bars[0]!.time === from, `starts at ${day(bars[0]!.time)}, not at ${day(from)}`);
      must(bars.at(-1)!.time <= to, `goes on until ${day(bars.at(-1)!.time)}, past ${day(to)}`);
      return `${bars.length} hours from ${day(from)}`;
    });
    if (a.tickers)
      await g.check(`Prices, ${name}`, async () => {
        const all = await a.tickers!(kind);
        if (!all.length && !list.some((i) => i.kind === kind)) return 'none, as intended';
        const t = all.find((x) => x.base === 'BTC');
        must(t !== undefined, 'BTC is missing');
        for (const x of all) note(x.base, kind, id, x.price);
        must(Math.abs(t.change24h) < 0.5, `a day's change of ${t.change24h}`);
        must(t.volume24h > 1e7, `a day's volume of ${formatUsd(t.volume24h)}`);
        return `${all.length} markets, BTC ${formatPrice(t.price)}, volume ${formatUsd(t.volume24h)}`;
      });
  }

  const btc = list.find((i) => i.base === 'BTC' && i.kind === 'perp');
  if (!btc) return g.print();
  let now: DerivativesQuote | undefined;
  if (a.derivatives)
    await g.check('Open interest and funding', async () => {
      const all = await a.derivatives!();
      now = all.find((q) => q.base === 'BTC');
      must(now !== undefined, 'BTC is missing');
      quotes.push(...all);
      for (const q of all) note(q.base, 'perp', id, q.markPrice);
      must(now.openInterest > 1e8, `open interest of ${formatUsd(now.openInterest)}`);
      must(Math.abs(now.fundingRate) < 0.01, `funding of ${now.fundingRate}`);
      const left = (now.nextFundingTime ?? 0) - Date.now();
      must(
        left > -60_000 && left <= now.fundingIntervalHours * HOUR,
        'the next funding is not within one interval',
      );
      const hours = [...new Set(all.map((q) => q.fundingIntervalHours))].sort((x, y) => x - y);
      return `${all.length} contracts, BTC ${formatUsd(now.openInterest)} open, funding ${formatFunding(now.fundingRate)} every ${now.fundingIntervalHours} h (all: every ${hours.join(', ')} h)`;
    });
  if (a.openInterestHistory)
    for (const interval of ['5m', '15m', '1h', '4h', '1d'] as const)
      await g.check(`Open interest, history per ${interval}`, async () => {
        const points = await a.openInterestHistory!(btc, interval, 200);
        checkSeries(points, interval === '1d' ? 25 : 100);
        if (now)
          must(
            near(points.at(-1)!.value, now.openInterest, 0.1),
            `ends at ${formatUsd(points.at(-1)!.value)}`,
          );
        return `${points.length} points since ${day(points[0]!.time)}, now ${formatUsd(points.at(-1)!.value)}`;
      });
  if (a.fundingHistory)
    await g.check('Funding, history', async () => {
      const points = await a.fundingHistory!(btc, 90);
      checkSeries(points, 200);
      const mean = points.reduce((s, p) => s + p.value, 0) / points.length;
      must(Math.abs(mean) < 0.001, `a mean of ${formatFunding(mean)} per 8 h`);
      return `${points.length} settlements since ${day(points[0]!.time)}, mean ${formatFunding(mean)} per 8 h, now ${formatFunding(fundingPer8h(now?.fundingRate ?? 0, now?.fundingIntervalHours ?? 8))}`;
    });
  if (a.longShortHistory)
    await g.check('Long and short accounts', async () => {
      const points = await a.longShortHistory!(btc, '1h', 100);
      checkSeries(
        points.map((p) => ({ time: p.time, value: p.long })),
        50,
      );
      const last = points.at(-1)!.long;
      must(last > 0.1 && last < 0.9, `${last} long`);
      return `${points.length} points, ${Math.round(last * 100)}% long`;
    });
  g.print();
}

async function others(): Promise<void> {
  const g = new Group('Other sources');
  await Promise.all([
    g.check('CoinGecko, assets', async () => {
      const all = await coinGeckoMarkets();
      const btc = all[0]!;
      must(btc.base === 'BTC' && all.length > 200, `${all.length} assets, first ${btc.base}`);
      must(btc.sparkline.length > 50, `a line of ${btc.sparkline.length} points`);
      must(btc.change1h !== null && btc.change7d !== null && btc.change1y !== null, 'changes are missing');
      for (const x of all) note(x.base, 'spot', 'coingecko' as VenueId, x.price);
      return `${all.length}, BTC ${formatPrice(btc.price)}, worth ${formatUsd(btc.marketCap)}`;
    }),
    g.check('CoinGecko, whole market', async () => {
      const d = await coinGeckoGlobal();
      must(d.marketCap > 1e11 && d.btcDominance > 0.2 && d.btcDominance < 0.9, JSON.stringify(d));
      return `${formatUsd(d.marketCap)}, BTC share ${(d.btcDominance * 100).toFixed(1)}%`;
    }),
    ...['BTC', 'ETH'].map((base) =>
      g.check(`Deribit, ${base} options`, async () => {
        const all = await deribitOptions(base);
        const expiries = new Set(all.map((o) => o.expiry));
        must(all.length > 200 && expiries.size > 5, `${all.length} contracts`);
        must(
          all.every((o) => o.expiry > Date.now() - HOUR),
          'some have expired',
        );
        const priced = all.filter((o) => o.markIv !== null && o.markIv > 5 && o.markIv < 500).length;
        must(
          priced > all.length * 0.9,
          `only ${priced} of ${all.length} with a volatility between 5 and 500`,
        );
        return `${all.length} contracts, ${expiries.size} expiries`;
      }),
    ),
    g.check('Fear and greed', async () => {
      const points = await fearGreedIndex(400);
      checkSeries(points, 390);
      must(
        points.every((p) => p.value >= 0 && p.value <= 100),
        'outside of 0 to 100',
      );
      return `${points.length} days until ${day(points.at(-1)!.time)}, now ${points.at(-1)!.value}`;
    }),
  ]);
  g.print();
}

/** The same coin must cost the same everywhere. A wrong contract size or two coins with one name would show here. */
async function compare(): Promise<void> {
  const g = new Group('Between the sources');
  const middle = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  const odd: string[] = [];
  /** Small coins and stocks after hours do trade at different prices, so a person has to judge these. */
  const apart: string[] = [];
  let compared = 0;
  const bases = new Set([...prices.keys()].map((k) => k.split(':')[1]!));
  for (const base of bases) {
    const all = (['perp', 'spot'] as const).flatMap((k) =>
      [...(prices.get(`${k}:${base}`) ?? [])].map(([venue, price]) => ({ venue, price, k })),
    );
    if (new Set(all.map((x) => x.venue)).size < 2) continue;
    compared++;
    const mid = middle(all.map((x) => x.price));
    const off = all.filter((x) => !near(x.price, mid, 0.05));
    if (off.length)
      (off.some((x) => x.price > mid * 1.5 || x.price < mid / 1.5) ? odd : apart).push(
        `${base} ${formatPrice(mid)}, but ${off.map((x) => `${x.venue} ${x.k} ${formatPrice(x.price)}`).join(', ')}`,
      );
  }
  await g.check('Prices', () => {
    const lines = (xs: string[]) => xs.map((x) => `\n           ${x}`).join('');
    must(!odd.length, `${odd.length} of ${compared} are not the same asset:${lines(odd)}`);
    return `${compared} assets have one price${apart.length ? `. More than 5% apart, so look whether they are the same:${lines(apart)}` : ''}`;
  });
  await g.check('Open interest', () => {
    const rows = [...new Set(quotes.map((q) => q.venue))].map((v) => {
      const mine = quotes.filter((q) => q.venue === v);
      return `${VENUE_NAMES[v]} ${formatUsd(mine.reduce((s, q) => s + (q.openInterest || 0), 0))}`;
    });
    must(rows.length > 0, 'nothing to add up');
    return rows.join(', ');
  });
  g.print();
}

/** The shortest candles and the ones that several exchanges need help with. */
const STREAMED = ['1m', '3d', '1w'] as const satisfies readonly Timeframe[];

/** Everything that arrives by itself, through the same code the app uses. */
async function streams(): Promise<void> {
  const g = new Group(`Streams, ${LISTEN_MS / 1000} seconds`);
  const source = new LiveSource();
  const started = Date.now();
  const seen = new Map<string, { n: number; first: number; last: unknown }>();
  const count = (what: string, payload: unknown, n = 1) => {
    const s = seen.get(what) ?? { n: 0, first: Date.now() - started, last: null };
    s.n += n;
    s.last = payload;
    seen.set(what, s);
  };
  const read = <T>(p: T | (() => T | null)) => (typeof p === 'function' ? (p as () => T | null)() : p);
  const crossed: string[] = [];
  const kinds = [
    ['perp', 'BTC'],
    ['spot', 'BTC'],
  ] as const;
  const priced = new Map<string, Set<string>>();
  source.subscribe({ type: 'tickers' }, (p) => {
    const all = read(p) ?? [];
    count('tickers', all, all.length);
    for (const t of all) priced.set(t.base, (priced.get(t.base) ?? new Set()).add(`${t.venue} ${t.kind}`));
  });
  source.subscribe({ type: 'liquidations' }, (p) => count('liquidations', read(p), read(p)?.length));
  for (const [kind, base] of kinds)
    source.subscribe({ type: 'trades', base, kind }, (p) => {
      for (const t of read(p) ?? []) count(`trades ${kind} ${t.venue}`, t);
    });
  const books = [...listed].flatMap(([venue, list]) =>
    kinds.flatMap(([kind, base]) =>
      list.filter((i) => i.kind === kind && i.base === base).map((i) => ({ venue, i })),
    ),
  );
  for (const { venue, i } of books) {
    source.subscribe(
      { type: 'book', base: i.base, kind: i.kind, venue, step: i.tickSize, depth: 50 },
      (p) => {
        const b = read(p);
        if (!b?.bids.length || !b.asks.length) return;
        count(`book ${i.kind} ${venue}`, b);
        if (b.bids[0]![0] >= b.asks[0]![0]) crossed.push(`${venue} ${i.kind}`);
      },
    );
    for (const tf of STREAMED)
      source.subscribe({ type: 'bar', key: i.key, tf }, (p) => {
        for (const b of read(p) ?? []) count(`candle ${tf} ${i.kind} ${venue}`, b);
      });
  }
  // Like a chart, which loads the past first and then follows the present.
  const loaded = new Map<string, Bar>();
  await Promise.all(
    books.flatMap(({ venue, i }) =>
      STREAMED.map(async (tf) => {
        const bars = await source.api.bars({ key: i.key, tf, range: { limit: 3 } });
        loaded.set(`candle ${tf} ${i.kind} ${venue}`, bars.at(-1)!);
      }),
    ),
  );
  await new Promise((r) => setTimeout(r, LISTEN_MS));

  const heard = (what: string, least: number, tell: (last: never) => string) =>
    g.check(what, () => {
      const s = seen.get(what);
      must(s !== undefined && s.n >= least, `${s?.n ?? 0} received`);
      return `${s.n}, the first after ${(s.first / 1000).toFixed(1)} s, ${tell(s.last as never)}`;
    });
  await heard('tickers', 100, (l: { base: string }[]) => `${l.length} in the last message`);
  await g.check('A price for everything', () => {
    const bases = new Set([...listed.values()].flat().map((i) => i.base));
    const none = [...bases].filter((b) => !priced.has(b));
    must(
      none.length < bases.size / 50,
      `none for ${none.length} of ${bases.size}: ${none.slice(0, 30).join(' ')}`,
    );
    const two = [...priced].filter(([, from]) => from.size > 1);
    must(two.length < bases.size / 50, `from two markets in turn: ${two.slice(0, 5).join('; ')}`);
    return `${bases.size - none.length} of ${bases.size} assets: ${tally([...priced.values()].map((v) => `from ${[...v][0]}`))}`;
  });
  for (const { venue, i } of books) {
    await heard(`book ${i.kind} ${venue}`, 10, (b: Parameters<typeof bookStats>[0]) => {
      const s = bookStats(b)!;
      must(s.spreadBps < 5, `a spread of ${s.spreadBps} bps`);
      return `${b.bids.length} and ${b.asks.length} levels around ${formatPrice(s.mid)}`;
    });
    await heard(`trades ${i.kind} ${venue}`, 1, (t: { price: number; size: number; time: number }) => {
      must(Math.abs(Date.now() - t.time) < 60_000, `the last one from ${day(t.time)}`);
      return `last ${t.size} at ${formatPrice(t.price)}`;
    });
    for (const tf of STREAMED) {
      const what = `candle ${tf} ${i.kind} ${venue}`;
      await heard(what, 1, (b: Bar) => {
        must(b.time >= barOpen(Date.now() - 20_000, tf), `the last one from ${day(b.time)}`);
        const start = loaded.get(what)!;
        // The stream has to go on from what was loaded.
        if (b.time === start.time)
          must(
            b.open === start.open &&
              b.high >= start.high &&
              b.low <= start.low &&
              b.volume >= start.volume * 0.999,
            `${JSON.stringify(b)} does not continue ${JSON.stringify(start)}`,
          );
        return `now ${formatPrice(b.close)}, volume ${b.volume.toPrecision(3)}`;
      });
    }
  }
  await g.check('Books', () => {
    must(!crossed.length, `crossed ${crossed.length} times: ${[...new Set(crossed)].join(', ')}`);
    return 'never crossed';
  });
  const liquidations = seen.get('liquidations');
  await g.check('Liquidations', () => `${liquidations?.n ?? 0} received. A quiet market has none`);
  await g.check('Connections', () =>
    source
      .status()
      .map((s) => `${s.venue} ${s.state}${s.only ? ` (${s.only} only)` : ''}`)
      .join(', '),
  );
  source.close();
  g.print();
}

const wanted = process.argv.slice(2);
const venues = VENUES.filter((v) => !wanted.length || wanted.includes(v));
await Promise.all([...venues.map(exchange), ...(wanted.length ? [] : [others()])]);
await compare();
await streams();
console.log(
  `\n${wrong ? `${wrong} wrong` : 'Everything that answered was right'}${silent ? `, ${silent} closed from this country` : ''}.`,
);
process.exit(wrong ? 1 : 0);
