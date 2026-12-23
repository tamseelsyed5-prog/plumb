import {
  formatMoney,
  formatPercent,
  formatPrice,
  formatSize,
  formatUsd,
  type PaperFill,
  type PaperOrder,
  type PaperPosition,
  paperStats,
  unrealizedPnl,
} from '@plumb/core';
import { clsx } from 'clsx';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { bracketPaper, cancelPaper, closePaper, equityOf, openPnl, usePaper } from '../../lib/paper.ts';
import { ticks, useTickBeat } from '../../lib/ticks.ts';
import { formatTime, useUtc } from '../../lib/time.ts';
import { toast } from '../../lib/toast.ts';
import { Button } from '../../ui/button.tsx';
import { Field, NumberInput } from '../../ui/controls.tsx';
import { type Col, Entries } from '../../ui/entries.tsx';
import { Empty } from '../../ui/feedback.tsx';
import { LivePrice, Signed, Stat } from '../../ui/figure.tsx';
import {
  Menu,
  MenuBody,
  MenuItem,
  MenuTrigger,
  Popover,
  PopoverBody,
  PopoverTrigger,
} from '../../ui/overlay.tsx';

/** Open profit of one position. Written straight to the page on every price change. */
export function LivePnl({ position }: { position: PaperPosition }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const write = (price: number) => {
      const pnl = unrealizedPnl(position, price);
      el.textContent = `${formatMoney(pnl, { sign: true })} (${formatPercent(pnl / position.margin, { digits: 1 })})`;
      el.classList.toggle('text-up', pnl > 0.005);
      el.classList.toggle('text-down', pnl < -0.005);
    };
    const now = ticks.get(position.base);
    if (now) write(now.price);
    return ticks.watch(position.base, (t) => write(t.price));
  }, [position]);
  return (
    <span ref={ref} className="font-medium" translate="no">
      –
    </span>
  );
}

const sideText = (s: 'long' | 'short') => (s === 'long' ? 'text-up' : 'text-down');

function Name({ base, children, tone }: { base: string; children: ReactNode; tone: string }) {
  return (
    <span className="whitespace-nowrap">
      <Link to={`/chart/${base}`} className="font-semibold hoverable:hover:underline">
        {base}
      </Link>{' '}
      <span className={tone}>{children}</span>
    </span>
  );
}

/** Edits the prices at which a position closes by itself. */
function Exits({ position: p }: { position: PaperPosition }) {
  const [open, setOpen] = useState(false);
  const [tp, setTp] = useState(p.takeProfit);
  const [sl, setSl] = useState(p.stopLoss);
  const long = p.side === 'long';
  const price = ticks.get(p.base)?.price ?? p.entry;
  const tpError =
    tp !== null && (long ? tp <= price : tp >= price)
      ? `Must be ${long ? 'above' : 'below'} ${formatPrice(price)}`
      : null;
  const slError =
    sl !== null && (long ? sl >= price : sl <= price)
      ? `Must be ${long ? 'below' : 'above'} ${formatPrice(price)}`
      : null;
  const set = p.takeProfit !== null || p.stopLoss !== null;
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setTp(p.takeProfit);
        setSl(p.stopLoss);
      }}
    >
      <PopoverTrigger className="num hit rounded-sm text-left underline decoration-line-strong underline-offset-3 hoverable:hover:decoration-ink">
        {set ? `${formatPrice(p.takeProfit)} / ${formatPrice(p.stopLoss)}` : 'Add exits'}
      </PopoverTrigger>
      <PopoverBody className="w-64">
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (tpError || slError) return;
            bracketPaper(p.base, { takeProfit: tp, stopLoss: sl });
            setOpen(false);
          }}
        >
          <Field label="Take profit" error={tpError}>
            {(f) => <NumberInput {...f} value={tp} onChange={setTp} placeholder="None" />}
          </Field>
          <Field label="Stop loss" error={slError}>
            {(f) => <NumberInput {...f} value={sl} onChange={setSl} placeholder="None" />}
          </Field>
          <Button type="submit" variant="primary" disabled={!!tpError || !!slError}>
            Save exits
          </Button>
        </form>
      </PopoverBody>
    </Popover>
  );
}

function CloseMenu({ base }: { base: string }) {
  const close = (share: number) => {
    const r = closePaper(base, share);
    if (!r.ok) toast('Could not close the position', { detail: r.error, tone: 'error' });
  };
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button size="sm">Close</Button>
      </MenuTrigger>
      <MenuBody>
        <MenuItem onSelect={() => close(1)}>Close all</MenuItem>
        <MenuItem onSelect={() => close(0.5)}>Close half</MenuItem>
        <MenuItem onSelect={() => close(0.25)}>Close a quarter</MenuItem>
      </MenuBody>
    </Menu>
  );
}

const leverageText = (x: number) => `${Number(x.toFixed(x < 10 ? 1 : 0))}×`;

const POSITION_COLUMNS: Col<PaperPosition>[] = [
  { head: 'Size', cell: (p) => `${formatSize(p.quantity)} (${formatUsd(p.quantity * p.entry)})` },
  { head: 'Entry', cell: (p) => formatPrice(p.entry) },
  { head: 'Price', cell: (p) => <LivePrice base={p.base} /> },
  { head: 'Liquidation', cell: (p) => formatPrice(p.liquidation) },
  { head: 'Margin', cell: (p) => formatMoney(p.margin) },
  { head: 'Profit', cell: (p) => <LivePnl position={p} /> },
  { head: 'Take profit / stop loss', cell: (p) => <Exits position={p} /> },
];

export function Positions({ empty }: { empty?: ReactNode }) {
  const { positions } = usePaper();
  if (!positions.length)
    return (
      <Empty title="No open positions" className="py-8">
        {empty ?? 'Trades you place with practice money appear here.'}
      </Empty>
    );
  return (
    <Entries
      label="Open positions"
      rows={positions}
      rowKey={(p) => p.base}
      title={(p) => (
        <Name base={p.base} tone={sideText(p.side)}>
          {p.side === 'long' ? 'Long' : 'Short'} {leverageText(p.leverage)}
        </Name>
      )}
      columns={POSITION_COLUMNS}
      action={(p) => <CloseMenu base={p.base} />}
    />
  );
}

const ORDER_COLUMNS: Col<PaperOrder>[] = [
  { head: 'Price', cell: (o) => formatPrice(o.price) },
  { head: 'Size', cell: (o) => `${formatSize(o.quantity)} (${formatUsd(o.quantity * o.price)})` },
  { head: 'Now', cell: (o) => <LivePrice base={o.base} /> },
  { head: 'Leverage', cell: (o) => (o.reduceOnly ? 'Reduce only' : leverageText(o.leverage)) },
  { head: 'Placed', cell: (o) => formatTime(o.createdAt, 'full') },
];

export function Orders() {
  const { orders } = usePaper();
  useUtc();
  if (!orders.length)
    return (
      <Empty title="No resting orders" className="py-8">
        Limit and stop orders wait here until the price reaches them. This page has to stay open for that.
      </Empty>
    );
  return (
    <Entries
      label="Resting orders"
      rows={orders}
      rowKey={(o) => o.id}
      title={(o) => (
        <Name base={o.base} tone={o.side === 'buy' ? 'text-up' : 'text-down'}>
          {o.side === 'buy' ? 'Buy' : 'Sell'} {o.type}
        </Name>
      )}
      columns={ORDER_COLUMNS}
      action={(o) => (
        <Button size="sm" onClick={() => cancelPaper(o.id)}>
          Cancel
        </Button>
      )}
    />
  );
}

const REASONS: Record<PaperFill['reason'], string> = {
  market: 'Market',
  limit: 'Limit',
  stop: 'Stop',
  'take-profit': 'Take profit',
  'stop-loss': 'Stop loss',
  liquidation: 'Liquidation',
  close: 'Closed by hand',
};
const FILL_COLUMNS: Col<PaperFill>[] = [
  { head: 'Time', cell: (f) => formatTime(f.time, 'full'), left: true },
  { head: 'Reason', cell: (f) => REASONS[f.reason], left: true },
  { head: 'Price', cell: (f) => formatPrice(f.price) },
  { head: 'Size', cell: (f) => formatSize(f.quantity) },
  { head: 'Fee', cell: (f) => formatMoney(f.fee) },
  {
    head: 'Profit',
    cell: (f) =>
      f.realized ? <Signed value={f.realized - f.fee} format={(v) => formatMoney(v, { sign: true })} /> : '–',
  },
];

export function Fills({ limit = 100 }: { limit?: number }) {
  const { fills } = usePaper();
  useUtc();
  if (!fills.length)
    return (
      <Empty title="No trades yet" className="py-8">
        Every filled order is listed here with its fee and result.
      </Empty>
    );
  return (
    <Entries
      label="Trade history"
      rows={fills.slice(0, limit)}
      rowKey={(f) => f.id}
      title={(f) => (
        <Name base={f.base} tone={f.side === 'buy' ? 'text-up' : 'text-down'}>
          {f.side === 'buy' ? 'Bought' : 'Sold'}
        </Name>
      )}
      columns={FILL_COLUMNS}
    />
  );
}

/** What the practice account is worth right now. */
export function AccountStats({ className }: { className?: string }) {
  const account = usePaper();
  useTickBeat(500);
  const equity = equityOf(account);
  const open = openPnl(account);
  const stats = paperStats(account);
  const margin = account.positions.reduce((s, p) => s + p.margin, 0);
  return (
    <dl className={clsx('grid grid-cols-3 gap-x-6 gap-y-3 sm:grid-cols-6', className)}>
      <Stat
        label="Account value"
        value={formatMoney(equity)}
        note={<Signed value={equity / account.startingBalance - 1} />}
      />
      <Stat label="Available" value={formatMoney(account.balance)} />
      <Stat label="Used as margin" value={formatMoney(margin)} />
      <Stat
        label="Open profit"
        value={<Signed value={open} format={(v) => formatMoney(v, { sign: true })} />}
      />
      <Stat
        label="Closed profit"
        value={<Signed value={stats.netPnl} format={(v) => formatMoney(v, { sign: true })} />}
        note="After fees"
      />
      <Stat
        label="Winning trades"
        value={stats.trades ? formatPercent(stats.winRate, { sign: false, digits: 0 }) : '–'}
        note={stats.trades ? `${stats.wins} of ${stats.trades}` : undefined}
      />
    </dl>
  );
}
