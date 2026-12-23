import type { Instrument, Timeframe } from '@plumb/core';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { jsonStorage } from '../../lib/storage.ts';

export type SidePanel = 'book' | 'trades' | 'liquidations' | 'info';
export type DockTab = 'positions' | 'orders' | 'history' | 'test';

/** How the chart page is arranged. Remembered on this device. */
interface Desk {
  panel: SidePanel;
  watchlist: boolean;
  watchlistId: string;
  side: boolean;
  ticket: boolean;
  dock: boolean;
  dockTab: DockTab;
  dockHeight: number;
  /** One book merged from every exchange, or only the one on the chart. */
  mergedBook: boolean;
  bookInUsd: boolean;
  /** Price grouping by asset. */
  bookStep: Record<string, number>;
  /** Hides trades below this USD size. */
  minTrade: number;
  allLiquidations: boolean;
  layoutId: string;
}

export const useDesk = create<Desk>()(
  persist(
    (): Desk => ({
      panel: 'book',
      watchlist: typeof matchMedia === 'function' && matchMedia('(min-width: 1500px)').matches,
      watchlistId: 'favorites',
      side: true,
      ticket: true,
      dock: false,
      dockTab: 'positions',
      dockHeight: 280,
      mergedBook: false,
      bookInUsd: false,
      bookStep: {},
      minTrade: 0,
      allLiquidations: false,
      layoutId: 'main',
    }),
    { name: 'plumb.desk', version: 1, storage: jsonStorage() },
  ),
);
export function setDesk(patch: Partial<Desk>): void {
  useDesk.setState(patch);
}

/** Phones show one chart, so their layout is kept apart: opening the app on one never takes a desktop grid apart. */
export const PHONE_LAYOUT = 'phone';

/** What the active chart shows right now, for the panels around it. */
interface ActiveChart {
  market: Instrument | null;
  timeframe: Timeframe;
  /** A price picked on the chart or in the book. `n` makes picking the same price twice count. */
  pick: { price: number; n: number } | null;
  alertAt: { base: string; price: number } | null;
  /** Instruments whose candles could not be loaded. */
  problems: Record<string, unknown>;
}
export const useActive = create<ActiveChart>()(() => ({
  market: null,
  timeframe: '1h',
  pick: null,
  alertAt: null,
  problems: {},
}));

interface Replay {
  active: boolean;
  playing: boolean;
  /** When the newest candle on the chart opened. */
  time: number | null;
  /** Candles still to come. */
  remaining: number;
  /** Between two candles while playing. */
  intervalMs: number;
}
export const NO_REPLAY: Replay = {
  active: false,
  playing: false,
  time: null,
  remaining: 0,
  intervalMs: 1_000,
};
/** The past being played back on the charts. Everything around them stays in the present. */
export const useReplay = create<Replay>()(() => NO_REPLAY);

export const pickPrice = (price: number): void =>
  useActive.setState((s) => ({ pick: { price, n: (s.pick?.n ?? 0) + 1 } }));

export function reportProblem(key: string, error: unknown): void {
  useActive.setState((s) => {
    if (!error && !(key in s.problems)) return s;
    const { [key]: _, ...rest } = s.problems;
    return { problems: error ? { ...rest, [key]: error } : rest };
  });
}
