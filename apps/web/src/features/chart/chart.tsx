import type { Instrument, Side } from '@plumb/core';
import { clsx } from 'clsx';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { DataStatus } from '../../app/status.tsx';
import { useMode } from '../../lib/feed.ts';
import { useDesktop, useSideways } from '../../lib/hooks.ts';
import { getDoc } from '../../lib/library.ts';
import { type MarketIndex, useMarkets } from '../../lib/market.ts';
import { usePaper } from '../../lib/paper.ts';
import { useFlag } from '../../lib/session.ts';
import { ButtonLink, IconButton } from '../../ui/button.tsx';
import { Segmented } from '../../ui/controls.tsx';
import { Empty, Failed, Loading } from '../../ui/feedback.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { AlertDialog } from '../alerts/dialog.tsx';
import { Fills, Orders, Positions } from '../paper/parts.tsx';
import { OrderBook } from './book.tsx';
import { setMarkets } from './engine/markets.ts';
import { contentsOf } from './engine/saved.ts';
import { ChartHeader } from './header.tsx';
import { InfoPanel } from './info.tsx';
import { LayersMenu } from './layers.tsx';
import { type Opening, openingOf } from './opening.ts';
import { ReplayBar } from './replay.tsx';
import {
  type DockTab,
  PHONE_LAYOUT,
  reportProblem,
  type SidePanel,
  setDesk,
  useActive,
  useDesk,
} from './state.ts';
import { StrategyTest } from './strategy.tsx';
import { LiquidationTape, Tape } from './tape.tsx';
import { PaperHint, Ticket } from './ticket.tsx';
import { Watchlist } from './watchlist.tsx';
import type { Workspace } from './workspace.tsx';

let engine: typeof import('./workspace.tsx')['ChartWorkspace'] | undefined;

/**
 * The engine is large. Prices, the book and the buttons around the chart do not wait for it. React's own `lazy`
 * would keep it back for another 300 ms once a placeholder has been shown.
 */
function useEngine() {
  const [Engine, setEngine] = useState(() => engine);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (Engine) return;
    import('./workspace.tsx').then((m) => {
      engine = m.ChartWorkspace;
      setEngine(() => engine);
    }, setError);
  }, [Engine]);
  // The page's error screen takes it from here.
  if (error) throw error;
  return Engine;
}

/** Real and simulated markets have nothing in common, so a change from one to the other starts over. */
export default function Chart() {
  return <ChartPage key={useMode().mode} />;
}

function ChartPage() {
  const base = useParams().base?.toUpperCase();
  const key = useSearchParams()[0].get('market');
  const wide = useDesktop();
  const chosen = useDesk((s) => s.layoutId);
  const layoutId = wide ? chosen : PHONE_LAYOUT;
  const { index, error, retry } = useMarkets();
  // The engine looks symbols up on its own, so it may only start once it can find them.
  const [known, setKnown] = useState<MarketIndex>();
  useEffect(() => {
    if (!index) return;
    setMarkets(index.all);
    setKnown(index);
  }, [index]);

  const frame = 'h-[calc(100dvh-var(--bar)-var(--dock)-env(safe-area-inset-bottom))]';
  if (!known && error)
    return <Failed what="the list of markets" error={error} retry={retry} className={frame} />;
  const saved = getDoc('layout', layoutId)?.data.state;
  const layout = contentsOf(typeof saved === 'string' ? saved : '');
  const opening = known && openingOf(known, { base, key }, layout.active);
  if (opening === undefined) return <Loading label="Loading markets" className={frame} />;
  if (opening === null)
    return (
      <Empty
        as="h1"
        title={`There is no market for ${base} on the connected exchanges`}
        className={frame}
        action={
          <>
            <ButtonLink to={`/asset/${base}`}>Asset page</ButtonLink>
            <ButtonLink to="/chart/BTC" variant="primary">
              Open Bitcoin
            </ButtonLink>
          </>
        }
      >
        Without trades there are no candles to draw.
      </Empty>
    );
  return (
    <div className={clsx('flex flex-col overflow-hidden', frame)}>
      <Desk
        opening={opening}
        layoutId={layoutId}
        // The other charts of the layout may be from exchanges that have yet to answer.
        ready={!known?.patient || !layout.others.some((v) => known.pending.includes(v))}
      />
    </div>
  );
}

function Desk({ opening, layoutId, ready }: { opening: Opening; layoutId: string; ready: boolean }) {
  const wide = useDesktop();
  const { mode } = useMode();
  const navigate = useNavigate();
  const shown = useActive((s) => s.market);
  const alertAt = useActive((s) => s.alertAt);
  const market = shown ?? opening.market;
  const problem = useActive((s) => s.problems[market.key]);
  const [attempt, setAttempt] = useState(0);
  const [alerting, setAlerting] = useState(false);
  const workspace = useRef<Workspace | null>(null);
  const go = useCallback(
    (m: Instrument) =>
      void navigate(`/chart/${m.base}?market=${encodeURIComponent(m.key)}`, { replace: true }),
    [navigate],
  );

  const Engine = useEngine();
  const chart = mode && (
    <>
      {Engine && ready ? (
        <Engine
          key={attempt}
          mode={mode}
          layoutId={layoutId}
          market={opening.replaces ? opening.market : null}
          compact={!wide}
          onMarket={go}
          handle={workspace}
        />
      ) : (
        <Loading label="Loading the chart" className="absolute inset-0" />
      )}
      {problem != null && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-paper">
          <Failed
            what={`${market.base} candles`}
            error={problem}
            retry={() => {
              reportProblem(market.key, null);
              setAttempt((n) => n + 1);
            }}
          />
        </div>
      )}
    </>
  );
  const parts = {
    market,
    workspace,
    chart,
    header: (end?: ReactNode) => (
      <ChartHeader
        market={market}
        onMarket={go}
        onAlert={() => setAlerting(true)}
        compact={!wide}
        workspace={workspace}
        end={end}
      />
    ),
  };
  return (
    <>
      {wide ? <Wide {...parts} /> : <Narrow {...parts} />}
      <AlertDialog
        open={alerting || alertAt !== null}
        onOpenChange={(o) => {
          setAlerting(o);
          if (!o) useActive.setState({ alertAt: null });
        }}
        base={alertAt?.base ?? market.base}
        price={alertAt?.price}
      />
    </>
  );
}

interface Parts {
  market: Instrument;
  workspace: RefObject<Workspace | null>;
  chart: ReactNode;
  /** With what else belongs into the row. */
  header(end?: ReactNode): ReactNode;
}

const PANELS: { value: SidePanel; label: string }[] = [
  { value: 'book', label: 'Book' },
  { value: 'trades', label: 'Trades' },
  { value: 'liquidations', label: 'Liquidations' },
  { value: 'info', label: 'Info' },
];

function Panel({ panel, market }: { panel: SidePanel; market: Instrument }) {
  switch (panel) {
    case 'book':
      return <OrderBook market={market} />;
    case 'trades':
      return <Tape market={market} />;
    case 'liquidations':
      return <LiquidationTape market={market} />;
    case 'info':
      return <InfoPanel market={market} />;
  }
}

function Wide({ market, workspace, chart, header }: Parts) {
  const desk = useDesk();
  const paper = useFlag('paper-trading');
  return (
    <>
      {header()}
      <div className="flex min-h-0 flex-1">
        {desk.watchlist && (
          <aside aria-label="Watchlist" className="w-60 shrink-0 border-r">
            <Watchlist active={market.base} />
          </aside>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1">{chart}</div>
          <ReplayBar workspace={workspace} />
          <Dock market={market} />
        </div>
        {desk.side && (
          <aside aria-label="Market data and orders" className="flex w-75 shrink-0 flex-col border-l">
            <div className="shrink-0 border-b p-1.5">
              <Segmented
                size="sm"
                className="w-full"
                label="Panel"
                value={desk.panel}
                onChange={(panel) => setDesk({ panel })}
                options={PANELS}
              />
            </div>
            <div className="min-h-2/5 flex-1 overflow-hidden">
              <Panel panel={desk.panel} market={market} />
            </div>
            {paper && (
              <section aria-label="Order" className="flex min-h-0 shrink flex-col border-t">
                <h2 className="flex h-9 shrink-0 items-center gap-1.5 pr-2 pl-3 text-sm">
                  Paper trade
                  <PaperHint />
                  <IconButton
                    label={desk.ticket ? 'Hide order form' : 'Show order form'}
                    side="top"
                    className="ml-auto"
                    aria-expanded={desk.ticket}
                    onClick={() => setDesk({ ticket: !desk.ticket })}
                  >
                    {desk.ticket ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
                  </IconButton>
                </h2>
                {desk.ticket && <Ticket key={market.base} market={market} />}
              </section>
            )}
          </aside>
        )}
      </div>
    </>
  );
}

type NarrowTab = 'chart' | SidePanel | 'positions';

function Narrow({ market, workspace, chart, header }: Parts) {
  const paper = useFlag('paper-trading');
  const count = usePaper().positions.length;
  // Sideways, the chart has the screen to itself, with one row above it. See the app's shell.
  const sideways = useSideways();
  const [chosen, setTab] = useState<NarrowTab>('chart');
  const tab = sideways ? 'chart' : chosen;
  const [order, setOrder] = useState<Side | null>(null);
  // A price tapped in the book opens the ticket, so the tap leads somewhere.
  const pick = useActive((s) => s.pick);
  const seen = useRef(pick?.n);
  useEffect(() => {
    if (!paper || !pick || pick.n === seen.current) return;
    seen.current = pick.n;
    setOrder((o) => o ?? 'buy');
  }, [pick, paper]);
  // A chart nobody can see should not cost battery. The engine may arrive after another tab has been opened.
  const started = useActive((s) => s.market !== null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above.
  useEffect(() => {
    if (tab === 'chart') workspace.current?.resume();
    else workspace.current?.suspend();
  }, [tab, workspace, started]);
  return (
    <>
      {header(
        sideways && (
          <>
            <LayersMenu workspace={workspace} compact />
            <DataStatus />
            {paper && <Sides className="hit h-8 px-3 text-xs" onPick={setOrder} />}
          </>
        ),
      )}
      {!sideways && (
        <div
          className={clsx(
            'flex shrink-0 items-center gap-1 border-b py-1.5 pl-3',
            tab === 'chart' ? 'pr-1' : 'pr-3',
          )}
        >
          <Segmented
            size="sm"
            className="scroll-hidden shrink! min-w-0 flex-1 overflow-x-auto"
            label="View"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'chart', label: 'Chart' },
              { value: 'book', label: 'Book' },
              { value: 'trades', label: 'Trades' },
              { value: 'liquidations', label: 'Liq.', title: 'Liquidations' },
              { value: 'info', label: 'Info' },
              ...(paper && count
                ? [{ value: 'positions' as const, label: `Open ${count}`, title: 'Open positions' }]
                : []),
            ]}
          />
          {tab === 'chart' && <LayersMenu workspace={workspace} compact />}
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        <div className={clsx('absolute inset-0', tab !== 'chart' && 'invisible')}>{chart}</div>
        {tab === 'positions' ? (
          <div className="absolute inset-0 overflow-y-auto px-4">
            <Positions />
          </div>
        ) : (
          tab !== 'chart' && (
            <div className="absolute inset-0">
              <Panel panel={tab} market={market} />
            </div>
          )
        )}
      </div>
      {tab === 'chart' && <ReplayBar workspace={workspace} compact />}
      {paper && !sideways && (
        <div className="grid shrink-0 grid-cols-2 gap-2 border-t px-3 py-2">
          <Sides className="h-10 text-sm" onPick={setOrder} />
        </div>
      )}
      <Dialog open={order !== null} onOpenChange={(o) => !o && setOrder(null)} title={`${market.base} order`}>
        <div className="-mx-3 -mt-1">
          {order && (
            <Ticket
              key={`${market.base}${order}`}
              market={market}
              side={order}
              onPlaced={() => setOrder(null)}
            />
          )}
        </div>
      </Dialog>
    </>
  );
}

/** The two ways to open the ticket on a phone. */
function Sides({ className, onPick }: { className: string; onPick(side: Side): void }) {
  return (['buy', 'sell'] as const).map((side) => (
    <button
      key={side}
      type="button"
      className={clsx('rounded-md font-semibold text-paper', side === 'buy' ? 'bg-up' : 'bg-down', className)}
      onClick={() => onPick(side)}
    >
      {side === 'buy' ? 'Buy' : 'Sell'}
    </button>
  ));
}

const MIN_DOCK = 140;

/** Positions, orders and the strategy tester under the chart. */
function Dock({ market }: { market: Instrument }) {
  const { dock: open, dockTab: tab, dockHeight: height } = useDesk();
  const { positions, orders } = usePaper();
  const timeframe = useActive((s) => s.timeframe);
  const paper = useFlag('paper-trading');
  const testing = useFlag('backtest');
  const tabs: { id: DockTab; label: string; count?: number }[] = [
    ...(paper
      ? [
          { id: 'positions' as const, label: 'Positions', count: positions.length },
          { id: 'orders' as const, label: 'Orders', count: orders.length },
          { id: 'history' as const, label: 'History' },
        ]
      : []),
    ...(testing ? [{ id: 'test' as const, label: 'Strategy test' }] : []),
  ];
  if (!tabs.length) return null;
  const now = tabs.find((t) => t.id === tab) ?? tabs[0]!;
  const resize = (h: number) =>
    setDesk({ dockHeight: Math.round(Math.max(MIN_DOCK, Math.min(window.innerHeight * 0.65, h))) });
  return (
    <section aria-label="Trading panel" className="relative shrink-0 border-t bg-paper">
      {open && <Splitter height={height} onChange={resize} />}
      <div className="flex h-9 items-center gap-4 px-3">
        {tabs.map((t) => {
          const active = open && t.id === now.id;
          return (
            <button
              key={t.id}
              type="button"
              aria-expanded={active}
              onClick={() => setDesk({ dock: !active, dockTab: t.id })}
              className={clsx(
                '-mt-px h-full border-t-2 font-medium text-sm transition-colors duration-100',
                active ? 'border-ink text-ink' : 'border-transparent text-ink-2 hoverable:hover:text-ink',
              )}
            >
              {t.label}
              {!!t.count && <span className="num ml-1.5 text-ink-3">{t.count}</span>}
            </button>
          );
        })}
        <IconButton
          label={open ? 'Hide panel' : 'Show panel'}
          side="top"
          className="-mr-1 ml-auto"
          onClick={() => setDesk({ dock: !open })}
        >
          {open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </IconButton>
      </div>
      {open && (
        <div style={{ height }} className="overflow-y-auto overscroll-contain border-t px-3">
          {now.id === 'positions' && <Positions />}
          {now.id === 'orders' && <Orders />}
          {now.id === 'history' && <Fills />}
          {now.id === 'test' && <StrategyTest market={market} timeframe={timeframe} />}
        </div>
      )}
    </section>
  );
}

function Splitter({ height, onChange }: { height: number; onChange(h: number): void }) {
  const start = useRef<{ y: number; h: number } | null>(null);
  const onKey = (e: KeyboardEvent) => {
    const by = { ArrowUp: 24, ArrowDown: -24 }[e.key];
    if (!by) return;
    e.preventDefault();
    onChange(height + by);
  };
  const onMove = (e: PointerEvent) =>
    start.current && onChange(start.current.h + start.current.y - e.clientY);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a separator that can be moved has no element of its own.
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize panel"
      aria-valuenow={height}
      aria-valuemin={MIN_DOCK}
      tabIndex={0}
      className="absolute inset-x-0 -top-1.5 z-10 h-3 cursor-row-resize touch-none"
      onKeyDown={onKey}
      onPointerDown={(e) => {
        start.current = { y: e.clientY, h: height };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={onMove}
      onPointerUp={() => {
        start.current = null;
      }}
    />
  );
}
