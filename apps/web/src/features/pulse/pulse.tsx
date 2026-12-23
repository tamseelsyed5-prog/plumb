import {
  formatDuration,
  formatPercent,
  formatUsd,
  type MarketEvent,
  type MarketEventKind,
  MINUTE,
  DEFAULT_THRESHOLDS as T,
  upcomingEvents,
} from '@plumb/core';
import { clsx } from 'clsx';
import { ArrowUp, ExternalLink } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMode } from '../../lib/feed.ts';
import { useDocs } from '../../lib/library.ts';
import { useNews, useUniverse } from '../../lib/market.ts';
import { newsEvent, standout, startPulse, useEvents } from '../../lib/pulse.ts';
import { useFlag } from '../../lib/session.ts';
import { formatTime, useNow, useUtc, zoneName } from '../../lib/time.ts';
import { AssetIcon } from '../../ui/asset.tsx';
import { Button } from '../../ui/button.tsx';
import { Chip } from '../../ui/controls.tsx';
import { Empty, explain, Loading, TextSkeleton } from '../../ui/feedback.tsx';
import { Page } from '../../ui/page.tsx';

type Topic = 'price' | 'liquidation' | 'funding' | 'interest' | 'news';
const TOPIC: Record<MarketEventKind, Topic> = {
  'price-move': 'price',
  liquidation: 'liquidation',
  'funding-flip': 'funding',
  'funding-extreme': 'funding',
  'oi-surge': 'interest',
  news: 'news',
};
const TOPICS: { id: Topic; label: string; one: string }[] = [
  { id: 'price', label: 'Price moves', one: 'Price' },
  { id: 'liquidation', label: 'Liquidations', one: 'Liquidation' },
  { id: 'funding', label: 'Funding', one: 'Funding' },
  { id: 'interest', label: 'Open interest', one: 'Open interest' },
  { id: 'news', label: 'Headlines', one: 'Headline' },
];

/** Assets on any watchlist or in any portfolio. */
function useFollowed(): ReadonlySet<string> {
  const lists = useDocs('watchlist');
  const portfolios = useDocs('portfolio');
  return useMemo(
    () =>
      new Set([
        ...lists.flatMap((l) => l.data.bases),
        ...portfolios.flatMap((p) => p.data.transactions.map((t) => t.base)),
      ]),
    [lists, portfolios],
  );
}

export default function Pulse() {
  const live = useEvents((s) => s.items);
  const ready = useEvents((s) => s.ready);
  useEffect(startPulse, []);
  const withNews = useFlag('news');
  const news = useNews();
  const now = useNow(30_000);
  const [topic, setTopic] = useState<Topic | null>(null);
  const [mine, setMine] = useState(false);
  const followed = useFollowed();
  const all = useMemo(
    () =>
      withNews && news.data?.data.length
        ? [...live, ...news.data.data.map(newsEvent)].sort((a, b) => b.time - a.time)
        : live,
    [live, news.data, withNews],
  );
  const scoped = useMemo(
    () => (mine ? all.filter((e) => e.base && followed.has(e.base)) : all),
    [all, mine, followed],
  );
  const counts = useMemo(() => {
    const out = new Map<Topic, number>();
    for (const e of scoped) out.set(TOPIC[e.kind], (out.get(TOPIC[e.kind]) ?? 0) + 1);
    return out;
  }, [scoped]);
  const shown = useMemo(
    () => (topic ? scoped.filter((e) => TOPIC[e.kind] === topic) : scoped),
    [scoped, topic],
  );
  const top = ready ? standout(live, now) : null;
  return (
    <Page
      title="Pulse"
      heading={top ? top.title : ready ? 'All quiet in the past hour' : <TextSkeleton lines={2} />}
      lead={
        top ? (
          `The most unusual thing of the past hour. ${top.detail}.`
        ) : ready ? (
          'Sharp moves, large liquidations and shifts in funding show up here the moment they happen.'
        ) : (
          <TextSkeleton lines={2} />
        )
      }
    >
      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label="Events" className="min-w-0">
          <div className="scroll-hidden -mx-(--gutter) flex gap-2 overflow-x-auto px-(--gutter) pb-3">
            <Chip active={topic === null} onClick={() => setTopic(null)}>
              Everything
            </Chip>
            {TOPICS.filter((t) => t.id !== 'news' || withNews).map((t) => (
              <Chip key={t.id} active={topic === t.id} onClick={() => setTopic(topic === t.id ? null : t.id)}>
                {t.label}
                <span className={clsx('num', topic === t.id ? 'opacity-70' : 'text-ink-3')}>
                  {counts.get(t.id) ?? 0}
                </span>
              </Chip>
            ))}
            <span className="mx-1 w-px shrink-0 bg-line" />
            <Chip active={mine} onClick={() => setMine((m) => !m)}>
              Only what I follow
            </Chip>
          </div>
          <Feed
            key={`${topic}${mine}${ready}`}
            events={shown}
            empty={
              mine && !followed.size ? (
                <Empty title="You do not follow anything yet" className="py-16">
                  Star an asset in Markets, or add it to your portfolio, and its events appear here.
                </Empty>
              ) : topic === 'news' ? (
                <NoNews error={news.error} />
              ) : !ready ? (
                <Loading className="h-80" />
              ) : (
                <Empty title="Nothing here yet" className="py-16">
                  Events are caught while the app is open. This list fills up as the market moves.
                </Empty>
              )
            }
          />
        </section>
        <aside className="grid content-start gap-8">
          <Schedule />
          <Rules />
        </aside>
      </div>
    </Page>
  );
}

function NoNews({ error }: { error: Error | null }) {
  const { mode } = useMode();
  return (
    <Empty title="No headlines" className="py-16">
      {mode === 'demo'
        ? 'Prices are simulated right now, but headlines never are. Switch to live data to read them.'
        : error
          ? explain(error)
          : 'The news feeds have nothing recent.'}
    </Empty>
  );
}

/** Newest first. Holds still while someone reads further down, and says what has arrived since. */
function Feed({ events, empty }: { events: readonly MarketEvent[]; empty: ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  const latest = useRef(events);
  const [held, setHeld] = useState<readonly MarketEvent[] | null>(null);
  const universe = useUniverse().data?.data;
  useUtc();
  useEffect(() => {
    latest.current = events;
  }, [events]);
  useEffect(() => {
    const el = top.current;
    if (!el) return;
    const seen = new IntersectionObserver(([e]) => {
      if (e) setHeld(e.isIntersecting || e.boundingClientRect.top > 0 ? null : latest.current);
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const shown = held ?? events;
  const fresh = held ? events.findIndex((e) => e.id === held[0]?.id) : 0;
  let day = '';
  return (
    <div className="relative">
      <div ref={top} className="absolute -top-16 h-16 w-px" />
      {fresh > 0 && (
        <div className="sticky top-[calc(var(--bar)+0.75rem)] z-10 h-0 text-center">
          <Button
            variant="primary"
            size="sm"
            className="shadow-float"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          >
            <ArrowUp size={13} />
            {fresh} new
          </Button>
        </div>
      )}
      {!shown.length && empty}
      <ul aria-label="Events, newest first" className="border-t empty:hidden">
        {shown.map((e) => {
          const date = formatTime(e.time, 'day');
          const turn = date !== day && day !== '';
          day = date;
          return (
            <li
              key={e.id}
              className="-mx-2 px-2 [contain-intrinsic-size:auto_60px] [content-visibility:auto]"
            >
              {turn && <h3 className="border-b bg-s1 px-2 py-1.5 font-medium text-ink-2 text-xs">{date}</h3>}
              <Entry event={e} image={universe?.find((a) => a.base === e.base)?.imageUrl} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const MARK = {
  up: 'M5 1L9.5 8.5H.5Z',
  down: 'M5 9L.5 1.5H9.5Z',
  neutral: 'M5 1.5a3.5 3.5 0 1 1 0 7a3.5 3.5 0 0 1 0-7Z',
};

function Entry({ event: e, image }: { event: MarketEvent; image: string | undefined }) {
  const kind = TOPICS.find((t) => t.id === TOPIC[e.kind])!.one;
  const body = (
    <>
      <time dateTime={new Date(e.time).toISOString()} className="num w-10 shrink-0 text-ink-3 text-sm">
        {formatTime(e.time, 'time')}
      </time>
      <svg
        viewBox="0 0 10 10"
        className={clsx(
          'size-2.5 shrink-0',
          e.tone === 'up' ? 'fill-up' : e.tone === 'down' ? 'fill-down' : 'fill-ink-3',
        )}
        aria-hidden="true"
      >
        <path d={MARK[e.tone]} />
      </svg>
      {e.base ? <AssetIcon base={e.base} src={image} size={24} /> : <span className="w-6 shrink-0" />}
      <span className="min-w-0 flex-1">
        <span className={clsx('block text-base leading-snug', e.weight >= 3 && 'font-semibold')}>
          {e.title}
        </span>
        <span className="block truncate text-ink-2 text-sm">{e.detail}</span>
      </span>
      <span className="hidden shrink-0 text-ink-3 text-xs sm:block">{kind}</span>
      {e.url && <ExternalLink size={14} className="shrink-0 text-ink-3" />}
    </>
  );
  const look = 'row-lit flex items-center gap-3 border-b py-2.5';
  return e.url ? (
    <a href={e.url} target="_blank" rel="noopener noreferrer" className={look}>
      {body}
    </a>
  ) : (
    <Link to={`/chart/${e.base}`} className={look}>
      {body}
    </Link>
  );
}

/** Dates that follow from fixed rules, so they are always right. */
function Schedule() {
  const now = useNow(30_000);
  const utc = useUtc();
  const events = useMemo(() => upcomingEvents(Math.floor(now / MINUTE) * MINUTE, 100), [now]);
  // The next of each, then whatever follows soonest. Weekly dates alone would push the big ones off the list.
  const shown = useMemo(() => {
    const titles = new Set<string>();
    return events.filter((e) => {
      if (titles.has(e.title)) return false;
      titles.add(e.title);
      return true;
    });
  }, [events]);
  return (
    <section>
      <h2 className="mb-1 text-base">Coming up</h2>
      <ul className="border-t">
        {shown.map((e) => (
          <li key={e.id} className="border-b py-2.5">
            <p className="flex items-baseline justify-between gap-3">
              <span className="font-medium">{e.title}</span>
              <span className="num shrink-0 text-ink-2 text-sm">in {formatDuration(e.time - now)}</span>
            </p>
            <p className="mt-0.5 text-ink-2 text-sm">
              {formatTime(e.time, 'full')} {zoneName(utc)}. {e.detail}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Rules() {
  const share = (v: number) => formatPercent(v, { sign: false, digits: v < 0.001 ? 2 : 0 });
  return (
    <section>
      <h2 className="mb-2 text-base">What makes the list</h2>
      <ul className="grid gap-1.5 text-ink-2 text-sm">
        <li>
          A price that moves {share(T.priceMove)} within {T.priceWindowMs / MINUTE} minutes.
        </li>
        <li>
          A liquidation above {formatUsd(T.liquidationFloor)}, or {share(T.liquidationShare)} of the asset’s
          daily futures volume if that is more.
        </li>
        <li>Funding that changes sign, or passes {share(T.fundingExtreme)} per 8 hours.</li>
        <li>Open interest that changes {share(T.oiChange)} within the hour.</li>
        <li>
          Small markets are left out. Prices need {formatUsd(T.volumeFloor)} of volume a day, and funding and
          open interest {formatUsd(T.openInterestFloor)} of open positions.
        </li>
      </ul>
      <p className="mt-3 text-sm">
        <Link
          to="/alerts"
          className="underline decoration-line-strong underline-offset-3 hoverable:hover:decoration-ink"
        >
          Set an alert
        </Link>{' '}
        <span className="text-ink-2">to be told about your own limits.</span>
      </p>
    </section>
  );
}
