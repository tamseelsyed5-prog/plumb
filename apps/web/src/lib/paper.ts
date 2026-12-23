import {
  accountEquity,
  cancelOrder,
  closePosition,
  createAccount,
  type DataMode,
  formatPrice,
  formatSize,
  type Level,
  type OrderRequest,
  onPrice,
  type PaperAccount,
  type PaperFill,
  type PaperResult,
  setBrackets,
  submitOrder,
  unrealizedPnl,
} from '@plumb/core';
import { feed } from './feed.ts';
import { whileLeader } from './leader.ts';
import { getDoc, putDoc, useLibrary } from './library.ts';
import { chime } from './notify.ts';
import { useSettings } from './settings.ts';
import { ticks } from './ticks.ts';
import { toast } from './toast.ts';

export const START_BALANCES = [1_000, 10_000, 100_000] as const;
const fresh = createAccount();
/** Trades at simulated prices and trades at real prices are kept in separate accounts. */
export const paperMode = (): DataMode => feed.mode.mode ?? 'demo';

export const getPaper = (): PaperAccount => getDoc('paper', paperMode())?.data ?? fresh;
export const usePaper = (): PaperAccount => useLibrary(getPaper);
const save = (a: PaperAccount): void => putDoc('paper', paperMode(), a);

const REASON: Record<PaperFill['reason'], string> = {
  market: '',
  limit: 'Limit order filled',
  stop: 'Stop order filled',
  'take-profit': 'Take profit reached',
  'stop-loss': 'Stop loss reached',
  liquidation: 'Position liquidated',
  close: '',
};

function announce(fills: readonly PaperFill[]): void {
  for (const f of fills) {
    toast(
      `${f.side === 'buy' ? 'Bought' : 'Sold'} ${formatSize(f.quantity)} ${f.base} at ${formatPrice(f.price)}`,
      {
        detail: [REASON[f.reason], 'Paper trade'].filter(Boolean).join('. '),
        tone: f.side === 'buy' ? 'up' : 'down',
      },
    );
  }
  if (fills.length && useSettings.getState().sound) chime();
}

const context = (base: string, levels?: readonly Level[]) => ({
  price: ticks.get(base)?.price ?? 0,
  time: Date.now(),
  levels,
});

function commit(r: PaperResult): PaperResult {
  if (r.ok) {
    save(r.account);
    announce(r.fills);
  }
  return r;
}

export const placeOrder = (req: OrderRequest, levels?: readonly Level[]): PaperResult =>
  commit(submitOrder(getPaper(), req, context(req.base, levels)));
export const closePaper = (base: string, share = 1, levels?: readonly Level[]): PaperResult =>
  commit(closePosition(getPaper(), base, context(base, levels), share));
export const cancelPaper = (id: string): void => save(cancelOrder(getPaper(), id));
export const bracketPaper = (base: string, b: { takeProfit: number | null; stopLoss: number | null }): void =>
  save(setBrackets(getPaper(), base, b));
export const resetPaper = (balance: number): void => save(createAccount(balance));

export const priceOf = (base: string): number | null => ticks.get(base)?.price ?? null;
export const equityOf = (a: PaperAccount): number => accountEquity(a, priceOf);
export const openPnl = (a: PaperAccount): number =>
  a.positions.reduce((s, p) => {
    const px = priceOf(p.base);
    return s + (px ? unrealizedPnl(p, px) : 0);
  }, 0);

/** Fills resting orders and closes positions at their triggers while the app is open. One tab does it. */
export function startPaper(): void {
  whileLeader('plumb-paper', () => {
    let stops: (() => void)[] = [];
    let watched = '';
    const arrange = () => {
      const a = getPaper();
      const bases = [...new Set([...a.positions, ...a.orders].map((x) => x.base))].sort();
      const key = `${paperMode()}:${bases.join()}`;
      if (key === watched) return;
      watched = key;
      for (const s of stops) s();
      stops = bases.map((base) =>
        ticks.watch(base, (t) => {
          const account = getPaper();
          const r = onPrice(account, base, t.price, Date.now());
          if (r.account === account) return;
          save(r.account);
          announce(r.fills);
        }),
      );
    };
    arrange();
    const offDocs = useLibrary.subscribe((s, prev) => {
      if (s.docs.paper !== prev.docs.paper) arrange();
    });
    const offMode = feed.onMode(arrange);
    return () => {
      for (const s of stops) s();
      offDocs();
      offMode();
    };
  });
}
