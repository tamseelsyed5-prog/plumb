import {
  type BookSnapshot,
  formatMoney,
  formatPercent,
  formatPrice,
  formatSize,
  type Instrument,
  type Level,
  MAX_LEVERAGE,
  maxQuantity,
  type OrderRequest,
  orderCost,
  type Side,
  submitOrder,
} from '@plumb/core';
import { clsx } from 'clsx';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { feed } from '../../lib/feed.ts';
import { useMarketIndex } from '../../lib/market.ts';
import { placeOrder, usePaper } from '../../lib/paper.ts';
import { useSettings } from '../../lib/settings.ts';
import { ticks, useTickBeat } from '../../lib/ticks.ts';
import { Button } from '../../ui/button.tsx';
import { Check, Field, NumberInput, Segmented, Slider } from '../../ui/controls.tsx';
import { Dialog, Hint } from '../../ui/overlay.tsx';
import { useActive } from './state.ts';

type OrderType = OrderRequest['type'];
type Unit = 'usd' | 'base';
const SHARES = [0.25, 0.5, 0.75, 1];
/** Market orders move the price a little, so "all" leaves room for that. */
const ROOM = 0.995;
const round = (v: number) => Number(v.toPrecision(6));

/** Follows the book that paper orders are filled against, without re-rendering for it. */
function useLevels(base: string, on: boolean) {
  const book = useRef<BookSnapshot | null>(null);
  const tick = ticks.get(base);
  const index = useMarketIndex();
  const market = tick && index?.byKey.get(`${tick.venue}:${tick.kind}:${base}`);
  useEffect(() => {
    if (!market || !on) return;
    const off = feed.subscribe(
      { type: 'book', base, kind: market.kind, venue: market.venue, step: market.tickSize, depth: 200 },
      (b) => {
        book.current = b;
      },
    );
    return () => {
      off();
      book.current = null;
    };
  }, [market, base, on]);
  return (side: Side): readonly Level[] | undefined =>
    side === 'buy' ? book.current?.asks : book.current?.bids;
}

/** Practice orders. They fill against the real order book, with fees and liquidation, but never reach an exchange. */
export function Ticket({
  market,
  side: startSide = 'buy',
  onPlaced,
}: {
  market: Instrument;
  side?: Side;
  onPlaced?(): void;
}) {
  const { base } = market;
  const account = usePaper();
  useTickBeat(500);
  const price = ticks.get(base)?.price ?? null;

  const [side, setSide] = useState<Side>(startSide);
  const [type, setType] = useState<OrderType>('market');
  const [level, setLevel] = useState<number | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [unit, setUnit] = useState<Unit>('usd');
  const [leverage, setLeverage] = useState(() =>
    Math.round(account.positions.find((p) => p.base === base)?.leverage ?? 5),
  );
  const [exits, setExits] = useState(false);
  const [takeProfit, setTakeProfit] = useState<number | null>(null);
  const [stopLoss, setStopLoss] = useState<number | null>(null);
  const [reduceOnly, setReduceOnly] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const levels = useLevels(base, amount !== null);

  // A price clicked in the book or on the chart becomes the price of the order.
  const pick = useActive((s) => s.pick);
  const seen = useRef(pick?.n);
  useEffect(() => {
    if (!pick || pick.n === seen.current) return;
    seen.current = pick.n;
    setLevel(pick.price);
    setType((t) => (t === 'market' ? 'limit' : t));
  }, [pick]);

  const at = type === 'market' ? price : level;
  const quantity = amount === null || !at ? 0 : unit === 'base' ? amount : amount / at;
  const request: OrderRequest = {
    base,
    side,
    type,
    quantity,
    price: type === 'market' ? undefined : (level ?? undefined),
    leverage,
    reduceOnly,
    takeProfit: exits ? takeProfit : null,
    stopLoss: exits ? stopLoss : null,
  };
  const now = { price: price ?? 0, time: 0, levels: levels(side) };
  const result = submitOrder(account, request, now);
  // What the position would look like. A resting order is shown as if it had just been filled at its own price.
  const filled =
    at && quantity > 0
      ? result.ok && result.fills.length
        ? result
        : submitOrder(
            account,
            { ...request, type: 'market' },
            { price: at, time: 0, levels: [[at, quantity]] },
          )
      : null;
  const fill = filled?.ok ? filled.fills[0] : undefined;
  const after = filled?.ok ? filled.account.positions.find((p) => p.base === base) : undefined;
  const slip = fill && price && type === 'market' ? Math.abs(fill.price / price - 1) : null;
  const margin = fill ? Math.max(0, orderCost(account, request, fill.price) - fill.fee) : null;

  const most = at ? maxQuantity(account, request, at) * (type === 'market' && !reduceOnly ? ROOM : 1) : 0;
  const setShare = (share: number) => at && setAmount(round(most * share * (unit === 'usd' ? at : 1)));
  const switchUnit = (next: Unit) => {
    if (next !== unit && amount !== null && at) setAmount(round(next === 'usd' ? amount * at : amount / at));
    setUnit(next);
  };

  const buy = side === 'buy';
  const verb = buy ? 'Buy' : 'Sell';
  const send = () => {
    setConfirming(false);
    const r = placeOrder(request, levels(side));
    if (!r.ok) return;
    setAmount(null);
    setTakeProfit(null);
    setStopLoss(null);
    onPlaced?.();
  };
  // Nothing is wrong with an empty form.
  const problem = amount !== null && !result.ok ? result.error : null;

  return (
    <form
      className="flex min-h-0 flex-col"
      aria-label="Paper trade"
      onSubmit={(e) => {
        e.preventDefault();
        if (!result.ok) return;
        if (useSettings.getState().confirmOrders) setConfirming(true);
        else send();
      }}
    >
      {/* In a short window the fields scroll and the button stays. */}
      <div className="grid gap-2.5 overflow-y-auto px-3 pt-1.5 pb-2.5">
        <fieldset className="grid grid-cols-2 gap-1">
          <legend className="sr-only">Side</legend>
          {(['buy', 'sell'] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={side === s}
              onClick={() => setSide(s)}
              className={clsx(
                'h-8 rounded-md font-medium text-sm transition-colors duration-100 coarse:h-10',
                side !== s && 'bg-s2 text-ink-2 hoverable:hover:text-ink',
                side === s && (s === 'buy' ? 'bg-up text-paper' : 'bg-down text-paper'),
              )}
            >
              {s === 'buy' ? 'Buy / long' : 'Sell / short'}
            </button>
          ))}
        </fieldset>

        <Segmented
          size="sm"
          className="w-full"
          label="Order type"
          value={type}
          onChange={(t) => {
            setType(t);
            if (t !== 'market' && level === null && price) setLevel(Number(price.toPrecision(6)));
          }}
          options={[
            { value: 'market', label: 'Market' },
            { value: 'limit', label: 'Limit' },
            { value: 'stop', label: 'Stop' },
          ]}
        />

        {type !== 'market' && (
          <Field label={type === 'limit' ? 'Limit price' : 'Trigger price'}>
            {(f) => <NumberInput {...f} value={level} onChange={setLevel} unit={market.quote} />}
          </Field>
        )}

        <div>
          <Field
            label={
              <span className="flex justify-between">
                Size <span className="num text-ink-3">{formatMoney(account.balance)} available</span>
              </span>
            }
          >
            {(f) => (
              <span className="flex gap-1">
                <NumberInput
                  {...f}
                  className="min-w-0 flex-1"
                  value={amount}
                  onChange={setAmount}
                  placeholder="0"
                />
                <Segmented
                  size="sm"
                  className="h-9 *:h-full! coarse:h-11"
                  label="Size in"
                  value={unit}
                  onChange={switchUnit}
                  options={[
                    { value: 'usd', label: 'USD' },
                    { value: 'base', label: base },
                  ]}
                />
              </span>
            )}
          </Field>
          <div className="mt-1.5 grid grid-cols-4 gap-1">
            {SHARES.map((s) => (
              <button
                key={s}
                type="button"
                disabled={!at || most <= 0}
                onClick={() => setShare(s)}
                className="num h-6 rounded-sm bg-s2 text-ink-2 text-xs transition-colors disabled:opacity-45 coarse:h-9 hoverable:hover:text-ink"
              >
                {s === 1 ? 'Max' : formatPercent(s, { sign: false, digits: 0 })}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className="text-ink-2">Leverage</span>
          <Slider
            label="Leverage"
            className="min-w-0 flex-1"
            value={leverage}
            onChange={setLeverage}
            min={1}
            max={MAX_LEVERAGE}
            format={(v) => `${v} times`}
          />
          <span className="num w-7 text-right font-medium">{leverage}×</span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <Check checked={exits} onChange={setExits}>
            Take profit, stop loss
          </Check>
          <Check checked={reduceOnly} onChange={setReduceOnly}>
            Reduce only
          </Check>
        </div>
        {exits && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Take profit">
              {(f) => <NumberInput {...f} value={takeProfit} onChange={setTakeProfit} placeholder="Price" />}
            </Field>
            <Field label="Stop loss">
              {(f) => <NumberInput {...f} value={stopLoss} onChange={setStopLoss} placeholder="Price" />}
            </Field>
          </div>
        )}

        <dl className="num grid grid-cols-2 gap-x-4 gap-y-1 border-t pt-2 text-xs">
          <Line label="Margin" value={margin === null ? '–' : formatMoney(margin)} />
          <Line label="Fee" value={fill ? formatMoney(fill.fee) : '–'} />
          <Line
            label={
              slip !== null ? (
                <>
                  Fill{' '}
                  <Hint label="Average fill">
                    The average price after eating through the order book,{' '}
                    {formatPercent(slip, { sign: false, digits: 3 })} away from the last price.
                  </Hint>
                </>
              ) : (
                'Fill'
              )
            }
            value={fill ? formatPrice(fill.price, { tick: market.tickSize }) : '–'}
          />
          <Line
            label="Liq. price"
            value={after && fill ? formatPrice(after.liquidation, { tick: market.tickSize }) : '–'}
          />
        </dl>
      </div>

      <div className="grid shrink-0 gap-2.5 px-3 pb-2.5">
        {problem && (
          <p role="alert" className="text-down text-xs">
            {problem}
          </p>
        )}
        <button
          type="submit"
          disabled={!result.ok}
          className={clsx(
            'h-9 rounded-md font-semibold text-paper text-sm transition-opacity duration-100 disabled:opacity-45 coarse:h-11',
            buy ? 'bg-up' : 'bg-down',
          )}
        >
          {verb} {base}
        </button>
      </div>

      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`${verb} ${formatSize(quantity)} ${base}?`}
        description="Paper trade. Nothing is sent to an exchange."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={send}>
              {verb} {base}
            </Button>
          </>
        }
      >
        <dl className="num grid gap-1.5 text-sm">
          <Line
            label="Order"
            value={
              type === 'market' ? 'Market' : `${type === 'limit' ? 'Limit' : 'Stop'} at ${formatPrice(level)}`
            }
          />
          <Line label="Leverage" value={`${leverage}×`} />
          <Line label="Margin needed" value={margin === null ? '–' : formatMoney(margin)} />
          <Line label="Liquidation price" value={after ? formatPrice(after.liquidation) : '–'} />
        </dl>
      </Dialog>
    </form>
  );
}

const Line = ({ label, value }: { label: ReactNode; value: ReactNode }) => (
  <div className="flex min-w-0 justify-between gap-2">
    <dt className="flex shrink-0 items-center gap-1 text-ink-3">{label}</dt>
    <dd className="truncate text-right">{value}</dd>
  </div>
);

export const PaperHint = () => (
  <Hint label="Paper trading">
    Practice with virtual money. Orders fill against the current order book of the asset's main market, with
    typical fees, margin and liquidation. Nothing is sent to an exchange.
  </Hint>
);
