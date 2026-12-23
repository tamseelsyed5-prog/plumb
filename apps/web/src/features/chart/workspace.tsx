import './engine/actions.ts';
import './engine/desk-layer.ts';
import './engine/heatmaps.ts';
import './engine/studies.ts';
import { VelaWorkspace } from '@luxalgo/vela/workspace';
import { type DataMode, type Instrument, VENUES } from '@plumb/core';
import { type RefObject, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { DEMO } from '../../config.ts';
import { useLatest } from '../../lib/hooks.ts';
import { getDoc, putDoc } from '../../lib/library.ts';
import { getAccess } from '../../lib/session.ts';
import { onTheme, useSettings } from '../../lib/settings.ts';
import { hasRoom } from '../../ui/gate.tsx';
import { chartZone, savedLayout } from './engine/ambient.ts';
import { DESK_LAYER } from './engine/desk-layer.ts';
import { attachDrawings } from './engine/drawings.ts';
import { forgetLastPrices } from './engine/last.ts';
import { CHART_TIMEFRAMES, instrumentOf, onMarkets, symbolOf, timeframeOf } from './engine/markets.ts';
import { attachMarks } from './engine/marks.ts';
import { PAGE_BARS, VenueProvider } from './engine/provider.ts';
import { followReplay } from './engine/replay.ts';
import { open } from './engine/saved.ts';
import { chartTheme } from './engine/theme.ts';
import { useActive } from './state.ts';

export type Workspace = VelaWorkspace;

/**
 * The charting engine, wrapped once. Everything outside this folder talks to it through `useActive` and the
 * returned handle, so an engine upgrade touches these files only.
 */
export function ChartWorkspace({
  mode,
  layoutId,
  market,
  compact,
  onMarket,
  handle,
}: {
  mode: DataMode;
  layoutId: string;
  /** From the address. Null keeps whatever the saved layout shows. */
  market: Instrument | null;
  /** One chart at a time, for phones. */
  compact: boolean;
  onMarket(market: Instrument): void;
  handle: RefObject<Workspace | null>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const wanted = useLatest(market);
  const report = useLatest(onMarket);
  const navigate = useLatest(useNavigate());

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    forgetLastPrices();
    const start = wanted.current ? symbolOf(wanted.current) : null;
    let gone = false;
    let crosshair: unknown;
    /** Charts that already have the person's own choice of overlays. New ones start with their orders and alerts shown. */
    const settled = new Set<string>();
    const ws = new VelaWorkspace(el, {
      layout: compact ? false : '1',
      symbol: start ?? 'binance:BTCUSDT.P',
      timeframe: '60',
      timeframes: ['1', '5', '15', '60', '240', '1D', '1W'].filter((t) => CHART_TIMEFRAMES.includes(t)),
      // Older candles load as the chart is scrolled back.
      history: { mode: 'paged', pageBars: PAGE_BARS },
      bars: 20_000,
      live: true,
      theme: chartTheme(),
      timezone: chartZone(),
      providers: Object.fromEntries(VENUES.map((v) => [v, () => new VenueProvider(v, mode === 'demo')])),
      topbar: {
        left: ['timeframes', 'style', 'indicators', 'compare', 'layout', 'plumb.replay'],
        // The pages that show the demo do not let it save files.
        right: ['undo-redo', 'panels', ...(DEMO ? [] : ['screenshot']), 'fullscreen'],
      },
      settings: { hidden: ['canvas.theme'] },
      // They are kept by asset instead, see `drawings.ts`.
      drawings: { clearOnSymbolChange: true },
      maxDevicePixelRatio: 2,
      // The engine would draw the candles in from left to right, so the latest price would come last.
      animations: matchMedia('(prefers-reduced-motion: reduce)').matches ? false : { intro: false },
      autofocus: !compact,
      persist: layoutId,
      storage: {
        get: (id) => {
          const saved = getDoc('layout', id)?.data.state;
          const ready = typeof saved === 'string' ? open(saved, start) : null;
          crosshair = ready?.crosshair;
          for (const c of ready?.charts ?? []) settled.add(c);
          return ready?.state ?? null;
        },
        set: (id, full) => {
          const old = getDoc('layout', id)?.data;
          const state = savedLayout(full);
          if (old?.state !== state) putDoc('layout', id, { name: old?.name ?? 'My layout', state });
        },
      },
    });
    handle.current = ws;

    let current = '';
    const read = () => {
      const cell = ws.active;
      const inst = instrumentOf(cell.symbol) ?? null;
      useActive.setState({ market: inst, timeframe: timeframeOf(cell.timeframe) ?? '1h' });
      if (inst && inst.key !== current) {
        current = inst.key;
        report.current(inst);
      }
    };
    const wired = new Map<string, () => void>();
    const wire = (id: string) => {
      const cell = ws.cell(id);
      if (!cell || wired.has(id)) return;
      const offDrawings = attachDrawings(ws, cell);
      const offMarks = attachMarks(cell);
      const offMarket = cell.chart.on('market:changed', () => {
        if (ws.active.id === id) read();
      });
      wired.set(id, () => {
        offDrawings();
        offMarks();
        offMarket();
      });
      void cell.chart.ready().then(() => {
        if (gone || settled.has(id) || ws.cell(id) !== cell) return;
        settled.add(id);
        cell.chart.addNativeIndicator(DESK_LAYER);
      });
    };
    const unwire = (id: string) => {
      wired.get(id)?.();
      wired.delete(id);
    };
    const offs = [
      // An exchange that was slow to answer may have a chart here.
      onMarkets(read),
      ws.on('cell:active', read),
      ws.on('cell:created', ({ id }) => wire(id)),
      ws.on('cell:destroyed', ({ id }) => unwire(id)),
      ws.on('layout:changed', () => {
        const max = getAccess().limits.chartPanes;
        if (max !== null && ws.cells().length > max) {
          hasRoom('chartPanes', ws.cells().length - 1, (to) => navigate.current(to));
          ws.setLayout(max >= 4 ? '4' : max >= 2 ? '2h' : '1');
        }
      }),
      followReplay(ws),
      onTheme(() => {
        ws.setTheme(chartTheme());
        // The engine's status line takes its colors from a chart's settings, and only when those are applied.
        for (const cell of ws.cells()) cell.chart.renderer.applyConfig({});
      }),
      useSettings.subscribe((s, prev) => {
        if (s.utc !== prev.utc) ws.setTimezone(chartZone(s.utc));
      }),
    ];
    for (const c of ws.cells()) wire(c.id);
    read();
    // On unless switched off. Only possible once the charts can draw.
    void ws.active.chart.ready().then(() => {
      if (!gone) ws.sync.set('crosshair', (crosshair ?? true) as true);
    });
    return () => {
      gone = true;
      for (const off of offs) off();
      for (const id of [...wired.keys()]) unwire(id);
      handle.current = null;
      ws.destroy();
    };
  }, [mode, layoutId, compact, handle, wanted, report, navigate]);

  // The address changed: a link, the search, the watchlist or the back button.
  useEffect(() => {
    const ws = handle.current;
    if (!ws || !market || instrumentOf(ws.active.symbol)?.key === market.key) return;
    ws.active.setSymbol(symbolOf(market));
  }, [market, handle]);

  // The engine places its lines of text by the height a browser gives them on its own.
  return <div ref={host} className="chart-host absolute inset-0 leading-[normal]" />;
}
