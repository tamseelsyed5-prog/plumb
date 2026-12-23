import {
  DAY,
  formatFunding,
  formatPrice,
  formatUsd,
  HOUR,
  type Instrument,
  MINUTE,
  VENUE_NAMES,
} from '@plumb/core';
import { clsx } from 'clsx';
import {
  Bell,
  ChevronDown,
  LayoutTemplate,
  List,
  PanelBottom,
  PanelRight,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useState } from 'react';
import { openSearch } from '../../app/command.tsx';
import { PRODUCT } from '../../config.ts';
import { feed } from '../../lib/feed.ts';
import { newId, putDoc, removeDoc, restoreDoc, useDocs } from '../../lib/library.ts';
import { useDerivatives, useMarketIndex, useUniverse } from '../../lib/market.ts';
import { ticks, useTickBeat } from '../../lib/ticks.ts';
import { useNow } from '../../lib/time.ts';
import { toast } from '../../lib/toast.ts';
import { AssetIcon, StarButton } from '../../ui/asset.tsx';
import { Button, IconButton } from '../../ui/button.tsx';
import { LiveChange, Signed } from '../../ui/figure.tsx';
import { NameDialog } from '../../ui/name-dialog.tsx';
import { Menu, MenuBody, MenuItem, MenuLabel, MenuLine, MenuRadio, MenuTrigger } from '../../ui/overlay.tsx';
import { savedLayout } from './engine/ambient.ts';
import { lastPrice, setLastPrice } from './engine/last.ts';
import { LayersMenu } from './layers.tsx';
import { MarketPrice } from './market-price.tsx';
import { PHONE_LAYOUT, setDesk, useDesk, useReplay } from './state.ts';
import type { Workspace } from './workspace.tsx';

export const marketName = (m: Pick<Instrument, 'venue' | 'kind'>): string =>
  `${VENUE_NAMES[m.venue]} ${m.kind === 'perp' ? 'perpetual' : 'spot'}`;

export function ChartHeader({
  market,
  onMarket,
  onAlert,
  compact,
  workspace,
  end,
}: {
  market: Instrument;
  onMarket(m: Instrument): void;
  onAlert(): void;
  compact: boolean;
  workspace: RefObject<Workspace | null>;
  /** What a phone held sideways has in this row and nowhere else. */
  end?: ReactNode;
}) {
  const { base } = market;
  const image = useUniverse().data?.data.find((a) => a.base === base)?.imageUrl;
  const desk = useDesk();
  useLiveTitle(market);
  usePriceDuringReplay(market);
  return (
    <header
      className={clsx(
        'flex shrink-0 items-center border-b pr-2 pl-3',
        end ? 'h-11 gap-2' : 'h-13 gap-1 lg:h-12',
      )}
    >
      <h1 className="sr-only">
        {base} chart, {marketName(market)}
      </h1>
      <button
        type="button"
        onClick={openSearch}
        aria-label={`${base}. Choose another asset`}
        className="flex h-9 items-center gap-2 rounded-md px-1.5 transition-colors duration-100 hoverable:hover:bg-s2"
      >
        <AssetIcon base={base} src={image} size={22} />
        <span className="font-semibold text-lg">{base}</span>
        <ChevronDown size={14} className="text-ink-3" />
      </button>
      <VenueMenu market={market} onMarket={onMarket} brief={Boolean(end)} />
      {!compact && <StarButton base={base} />}
      <div className={clsx('num flex items-baseline gap-2', compact ? 'ml-auto' : 'ml-2')}>
        <span className="font-semibold text-lg">
          <MarketPrice market={market} />
        </span>
        <LiveChange base={base} className="font-medium text-sm" />
      </div>
      {compact ? (
        <>
          <IconButton label="New alert" onClick={onAlert}>
            <Bell size={17} />
          </IconButton>
          {end}
        </>
      ) : (
        <>
          <Facts market={market} />
          <IconButton label="New alert" onClick={onAlert}>
            <Bell size={16} />
          </IconButton>
          <LayersMenu workspace={workspace} />
          <LayoutMenu workspace={workspace} />
          <span className="mx-1 h-5 w-px bg-line" />
          <IconButton
            label="Watchlist"
            pressed={desk.watchlist}
            onClick={() => setDesk({ watchlist: !desk.watchlist })}
          >
            <List size={16} />
          </IconButton>
          <IconButton
            label="Positions and tests"
            pressed={desk.dock}
            onClick={() => setDesk({ dock: !desk.dock })}
          >
            <PanelBottom size={16} />
          </IconButton>
          <IconButton
            label="Order book and ticket"
            pressed={desk.side}
            onClick={() => setDesk({ side: !desk.side })}
          >
            <PanelRight size={16} />
          </IconButton>
        </>
      )}
    </header>
  );
}

/** The chart stops listening to its market while it plays the past. The price above it goes on. */
function usePriceDuringReplay({ key }: Instrument): void {
  const replaying = useReplay((s) => s.active);
  useEffect(() => {
    if (!replaying) return;
    return feed.subscribe({ type: 'bar', key, tf: '1m' }, (bars) => {
      const now = bars.at(-1);
      if (now) setLastPrice(key, now.close);
    });
  }, [key, replaying]);
}

/** Shows the price in the browser tab, for people who keep the chart in the background. */
function useLiveTitle({ key, base, tickSize: tick }: Instrument): void {
  useEffect(() => {
    const write = () => {
      const price = lastPrice(key) ?? ticks.get(base)?.price;
      document.title = `${base}${price ? ` ${formatPrice(price, { tick })}` : ''} · ${PRODUCT}`;
    };
    write();
    const timer = setInterval(write, 1_000);
    return () => clearInterval(timer);
  }, [key, base, tick]);
}

function VenueMenu({
  market,
  onMarket,
  brief,
}: {
  market: Instrument;
  onMarket(m: Instrument): void;
  brief: boolean;
}) {
  const markets = useMarketIndex()?.byBase.get(market.base) ?? [market];
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="gap-1! px-1.5!"
          aria-label={`${marketName(market)}. Choose another exchange`}
        >
          <span className="size-2 rounded-[2px]" style={{ background: `var(--venue-${market.venue})` }} />
          {!brief && <span className="max-sm:hidden">{marketName(market)}</span>}
          <span className={brief ? undefined : 'sm:hidden'}>{VENUE_NAMES[market.venue]}</span>
          <ChevronDown size={13} />
        </Button>
      </MenuTrigger>
      <MenuBody align="start">
        <MenuLabel>{market.base} trades on</MenuLabel>
        <MenuRadio
          value={market.key}
          onChange={(key) => {
            const next = markets.find((m) => m.key === key);
            if (next) onMarket(next);
          }}
          options={markets.map((m) => ({
            value: m.key,
            label: (
              <span className="flex items-center gap-2">
                <span className="size-2 rounded-[2px]" style={{ background: `var(--venue-${m.venue})` }} />
                {marketName(m)}
              </span>
            ),
          }))}
        />
      </MenuBody>
    </Menu>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="num shrink-0 leading-tight">
    <dt className="text-2xs text-ink-3">{label}</dt>
    <dd className="font-medium text-xs">{children}</dd>
  </div>
);

/** The day's figures, the most useful first. What does not fit wraps into a row below, which is cut off. */
function Facts({ market }: { market: Instrument }) {
  useTickBeat(1_000);
  const t = ticks.get(market.base);
  const d = useDerivatives().byBase.get(market.base);
  const quote = d?.quotes.find((q) => q.venue === market.venue);
  return (
    <dl className="ml-5 flex h-8 min-w-0 flex-1 flex-wrap content-start gap-x-5 gap-y-4 overflow-hidden">
      <Fact label="24 h volume">{formatUsd(quote?.volume24h ?? t?.volume24h)}</Fact>
      {d && <Fact label="Open interest">{formatUsd(quote?.openInterest ?? d.openInterest)}</Fact>}
      {quote && (
        <Fact label={`Funding, ${quote.fundingIntervalHours} h`}>
          <Signed value={quote.fundingRate} format={formatFunding} />{' '}
          {quote.nextFundingTime !== null && (
            <span className="font-normal text-ink-3">
              in <Countdown to={quote.nextFundingTime} />
            </span>
          )}
        </Fact>
      )}
      <Fact label="24 h high">{formatPrice(t?.high24h, { tick: market.tickSize })}</Fact>
      <Fact label="24 h low">{formatPrice(t?.low24h, { tick: market.tickSize })}</Fact>
    </dl>
  );
}

const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
function Countdown({ to }: { to: number }) {
  const left = Math.max(0, to - useNow(1_000));
  if (!(left < DAY)) return <>–</>;
  return (
    <span className="tabular-nums">
      {two(left / HOUR)}:{two((left % HOUR) / MINUTE)}:{two((left % MINUTE) / 1_000)}
    </span>
  );
}

/** Arrangements of charts, indicators and styles, kept in the library so they follow the account. */
export function LayoutMenu({ workspace }: { workspace: RefObject<Workspace | null> }) {
  const layouts = useDocs('layout').filter((l) => l.id !== PHONE_LAYOUT);
  const id = useDesk((s) => s.layoutId);
  const current = layouts.find((l) => l.id === id);
  const [naming, setNaming] = useState<'copy' | 'rename' | null>(null);
  const options = [
    ...(layouts.some((l) => l.id === 'main') ? [] : [{ value: 'main', label: 'My layout' }]),
    ...layouts.map((l) => ({ value: l.id, label: l.data.name })),
  ];
  const state = () => {
    const now = workspace.current?.getState();
    return now ? savedLayout(JSON.stringify(now)) : (current?.data.state ?? '');
  };
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="sm" className="max-w-40 text-sm!">
            <LayoutTemplate size={15} />
            <span className="truncate max-xl:sr-only">{current?.data.name ?? 'My layout'}</span>
            <ChevronDown size={13} />
          </Button>
        </MenuTrigger>
        <MenuBody>
          <MenuLabel>Layouts save themselves</MenuLabel>
          <MenuRadio value={id} onChange={(next) => setDesk({ layoutId: next })} options={options} />
          <MenuLine />
          <MenuItem onSelect={() => setNaming('copy')}>
            <Plus size={15} />
            Save as new layout
          </MenuItem>
          <MenuItem onSelect={() => setNaming('rename')}>
            <Pencil size={15} />
            Rename
          </MenuItem>
          {current && layouts.length > 1 && (
            <MenuItem
              onSelect={() => {
                setDesk({ layoutId: layouts.find((l) => l.id !== id)!.id });
                removeDoc('layout', id);
                toast(`${current.data.name} deleted`, {
                  action: { label: 'Undo', run: () => restoreDoc(current) },
                });
              }}
            >
              <Trash2 size={15} />
              Delete
            </MenuItem>
          )}
        </MenuBody>
      </Menu>
      {naming && (
        <NameDialog
          title={naming === 'copy' ? 'Save as new layout' : 'Rename layout'}
          initial={naming === 'rename' ? (current?.data.name ?? 'My layout') : ''}
          onClose={() => setNaming(null)}
          onSave={(name) => {
            if (naming === 'rename')
              return putDoc('layout', id, { state: current?.data.state ?? state(), name });
            const next = newId();
            putDoc('layout', next, { name, state: state() });
            setDesk({ layoutId: next });
          }}
        />
      )}
    </>
  );
}
