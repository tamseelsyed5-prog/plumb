import { formatMoney, formatUsd, settledBalance } from '@plumb/core';
import { ChartCandlestick } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ChartFrame } from '../../charts/frame.tsx';
import { type Series, TimeChart, timeTable } from '../../charts/time-chart.tsx';
import { useDesktop } from '../../lib/hooks.ts';
import { getDoc, restoreDoc } from '../../lib/library.ts';
import { equityOf, paperMode, resetPaper, START_BALANCES, usePaper } from '../../lib/paper.ts';
import { useFlag } from '../../lib/session.ts';
import { useTickBeat } from '../../lib/ticks.ts';
import { useNow } from '../../lib/time.ts';
import { toast } from '../../lib/toast.ts';
import { Button, ButtonLink } from '../../ui/button.tsx';
import { Segmented } from '../../ui/controls.tsx';
import { Empty } from '../../ui/feedback.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { Section } from '../../ui/page.tsx';
import { AccountStats, Fills, Orders, Positions } from '../paper/parts.tsx';
import { PortfolioPage } from './frame.tsx';

export default function Practice() {
  const allowed = useFlag('paper-trading');
  const account = usePaper();
  useTickBeat(1_000);
  const [resetting, setResetting] = useState(false);
  if (!allowed)
    return (
      <Empty
        as="h1"
        title="Practice trading is switched off"
        className="min-h-[60dvh]"
        action={<ButtonLink to="/portfolio">Go to your holdings</ButtonLink>}
      />
    );
  const used = account.fills.length > 0 || account.orders.length > 0;
  const profit = equityOf(account) - account.startingBalance;
  return (
    <PortfolioPage
      title="Practice trading"
      heading={
        !used || Math.abs(profit) < 0.5 ? (
          'Practice with made-up money'
        ) : (
          <>
            Your practice account is {profit > 0 ? 'up' : 'down'}{' '}
            <span className={profit > 0 ? 'text-up' : 'text-down'}>{formatUsd(Math.abs(profit))}</span>
          </>
        )
      }
      lead="Futures trades at market prices, with fees, margin and liquidation worked out as an exchange would. Nothing here reaches an exchange."
      actions={
        <>
          {used && <Button onClick={() => setResetting(true)}>Start over</Button>}
          <ButtonLink to="/chart" variant="primary">
            <ChartCandlestick size={15} />
            Trade on the chart
          </ButtonLink>
        </>
      }
    >
      <AccountStats className="mt-5 border-y py-3" />
      {account.fills.length > 1 && (
        <div className="mt-6">
          <Balance />
        </div>
      )}
      <Section>
        <h2 className="mb-2 text-base">Open positions</h2>
        <Positions
          empty={
            used
              ? undefined
              : 'Open the chart, choose Buy or Sell in the trading panel, and your position appears here.'
          }
        />
      </Section>
      {account.orders.length > 0 && (
        <Section>
          <h2 className="mb-2 text-base">Resting orders</h2>
          <Orders />
        </Section>
      )}
      {account.fills.length > 0 && (
        <Section>
          <h2 className="mb-2 text-base">Trades</h2>
          <Fills />
        </Section>
      )}
      <ResetDialog open={resetting} onClose={() => setResetting(false)} />
    </PortfolioPage>
  );
}

function Balance() {
  const account = usePaper();
  const wide = useDesktop();
  const now = useNow(60_000);
  const series = useMemo((): Series[] => {
    const steps = settledBalance(account);
    const last = steps.at(-1);
    return [
      {
        id: 'balance',
        label: 'Balance',
        color: 'var(--ink)',
        step: true,
        points: last ? [...steps, { time: Math.max(now, last.time), value: last.value }] : [],
      },
    ];
  }, [account, now]);
  return (
    <ChartFrame
      title="Balance after each trade"
      hint="Fees and closed profit only. Open positions are not counted until they close."
      table={timeTable(series, (v) => formatMoney(v))}
    >
      <TimeChart
        series={series}
        height={wide ? 220 : 180}
        format={(v) => formatMoney(v)}
        axisFormat={formatUsd}
        label="Practice balance after each trade"
      />
    </ChartFrame>
  );
}

function ResetDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const [balance, setBalance] = useState('10000');
  const reset = () => {
    const before = getDoc('paper', paperMode());
    resetPaper(Number(balance));
    onClose();
    toast('New practice account ready', {
      detail: `${formatUsd(Number(balance))} to trade with.`,
      action: before && { label: 'Undo', run: () => restoreDoc(before) },
    });
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Start over"
      description="Closes every position and clears the trades, then gives you a new balance."
      width="max-w-sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={reset}>
            Start over
          </Button>
        </>
      }
    >
      <Segmented
        label="Starting balance"
        value={balance}
        onChange={setBalance}
        className="flex"
        options={START_BALANCES.map((b) => ({ value: String(b), label: `$${b.toLocaleString('en-US')}` }))}
      />
    </Dialog>
  );
}
