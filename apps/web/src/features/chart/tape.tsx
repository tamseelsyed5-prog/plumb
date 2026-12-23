import {
  formatAgo,
  formatCompact,
  formatPrice,
  formatUsd,
  type Instrument,
  type Trade,
  VENUE_NAMES,
} from '@plumb/core';
import { clsx } from 'clsx';
import { memo, useMemo } from 'react';
import { Link } from 'react-router';
import { useDerivatives, useLiquidations, useTrades } from '../../lib/market.ts';
import { formatTime, useNow, useUtc } from '../../lib/time.ts';
import { venueColor } from '../../ui/asset.tsx';
import { Segmented, Select } from '../../ui/controls.tsx';
import { Empty, Loading } from '../../ui/feedback.tsx';
import { Tip } from '../../ui/overlay.tsx';
import { Scroller } from '../../ui/scroller.tsx';
import { pickPrice, setDesk, useDesk } from './state.ts';

const SIZES = [0, 1_000, 10_000, 50_000, 100_000, 500_000];
const SHOWN = 80;
/** From this size a trade stands out. */
const LARGE = 100_000;

export function Tape({ market }: { market: Instrument }) {
  const min = useDesk((s) => s.minTrade);
  const trades = useTrades(market.base, market.kind);
  const shown = useMemo(() => trades.filter((t) => t.price * t.size >= min).slice(0, SHOWN), [trades, min]);
  useUtc();
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-3 py-2 text-ink-2 text-xs">
        All exchanges
        <Select
          compact
          aria-label="Smallest trade to show"
          value={min}
          onChange={(e) => setDesk({ minTrade: Number(e.target.value) })}
        >
          {SIZES.map((s) => (
            <option key={s} value={s}>
              {s ? `From ${formatUsd(s)}` : 'Any size'}
            </option>
          ))}
        </Select>
      </div>
      <Head labels={['Price', `Size, ${market.base}`, 'Time']} />
      <Scroller label="Latest trades" className="min-h-0 flex-1">
        {shown.length ? (
          shown.map((t) => <TradeRow key={`${t.venue}${t.id}`} t={t} tick={market.tickSize} />)
        ) : trades.length ? (
          <Empty title={`No trades from ${formatUsd(min)} yet`} className="py-8" />
        ) : (
          <Loading label="Waiting for trades" className="h-40" />
        )}
      </Scroller>
    </div>
  );
}

const Head = ({ labels }: { labels: string[] }) => (
  <div className="num grid grid-cols-3 px-3 pb-1 text-2xs text-ink-3">
    {labels.map((l, i) => (
      <span key={l} className={clsx(i > 0 && 'text-right')}>
        {l}
      </span>
    ))}
  </div>
);

const TradeRow = memo(function TradeRow({ t, tick }: { t: Trade; tick: number }) {
  const big = t.price * t.size >= LARGE;
  const buy = t.side === 'buy';
  return (
    <button
      type="button"
      tabIndex={-1}
      onClick={() => pickPrice(t.price)}
      title={`${buy ? 'Bought' : 'Sold'} on ${VENUE_NAMES[t.venue]}, ${formatUsd(t.price * t.size)}`}
      className={clsx(
        'num grid h-5 w-full grid-cols-3 items-center px-3 text-left text-sm coarse:h-6.5',
        big && (buy ? 'bg-up-wash font-medium' : 'bg-down-wash font-medium'),
      )}
    >
      <span className={clsx('flex items-center gap-1.5', buy ? 'text-up' : 'text-down')}>
        <span className="size-1.5 shrink-0 rounded-[1px]" style={{ background: venueColor(t.venue) }} />
        {formatPrice(t.price, { tick })}
      </span>
      <span className="text-right">{formatCompact(t.size)}</span>
      <span className={clsx('text-right', big ? 'text-ink-2' : 'text-ink-3')}>
        {formatTime(t.time, 'seconds')}
      </span>
    </button>
  );
});

export function LiquidationTape({ market }: { market: Instrument }) {
  const all = useDesk((s) => s.allLiquidations);
  const items = useLiquidations();
  const now = useNow(5_000);
  const shown = useMemo(
    () => items.filter((l) => all || l.base === market.base).slice(0, SHOWN),
    [items, all, market.base],
  );
  const tracked = useDerivatives().byBase.has(market.base);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center px-3 py-2">
        <Segmented
          size="sm"
          label="Markets"
          value={all ? 'all' : 'one'}
          onChange={(v) => setDesk({ allLiquidations: v === 'all' })}
          options={[
            { value: 'one', label: market.base },
            { value: 'all', label: 'All assets' },
          ]}
        />
        <Link to="/derivatives/liquidations" className="ml-auto text-ink-2 text-xs hoverable:hover:text-ink">
          More detail
        </Link>
      </div>
      <Head labels={['Position', 'Size', 'Ago']} />
      <Scroller label="Latest liquidations" className="min-h-0 flex-1">
        {shown.map((l) => (
          <div
            key={l.id}
            className={clsx(
              'num grid h-6 grid-cols-3 items-center px-3 text-sm coarse:h-7.5',
              l.notional >= LARGE && (l.side === 'long' ? 'bg-down-wash' : 'bg-up-wash'),
            )}
          >
            <Tip label={`${VENUE_NAMES[l.venue]} at ${formatPrice(l.price)}`} side="left">
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  className="size-1.5 shrink-0 rounded-[1px]"
                  style={{ background: venueColor(l.venue) }}
                />
                {all && <span className="truncate font-medium">{l.base}</span>}
                <span className={l.side === 'long' ? 'text-down' : 'text-up'}>
                  {l.side === 'long' ? 'Long' : 'Short'}
                </span>
              </span>
            </Tip>
            <span className="text-right font-medium">{formatUsd(l.notional)}</span>
            <span className="text-right text-ink-2">{formatAgo(l.time, now)}</span>
          </div>
        ))}
        {!shown.length && (
          <Empty title={all || tracked ? 'None yet' : 'No futures for this asset'} className="py-8">
            {(all || tracked) && 'Liquidations appear here as they happen.'}
          </Empty>
        )}
      </Scroller>
    </div>
  );
}
