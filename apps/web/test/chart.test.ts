import { describe, expect, it } from 'vitest';
import { mixHex } from '../src/charts/ramp.ts';
import { contentsOf, open, slim } from '../src/features/chart/engine/saved.ts';
import { niceStep, unitFor } from '../src/features/chart/engine/series.ts';

describe('saved layouts', () => {
  const dark = { theme: ['#0F1011', '#e8e8e8', 'Archivo'], zone: 'Europe/Berlin' };
  const layout = {
    layout: '2h',
    timezone: 'Europe/Berlin',
    activeCellId: 'b',
    sync: { symbol: true, crosshair: true },
    charts: [
      { id: 'a', symbol: 'binance:perp:BTC', drawings: [{ id: 1 }] },
      {
        id: 'b',
        symbol: 'binance:perp:ETH',
        rendererConfig: {
          background: '#0f1011',
          grid: { color: 'rgba(15, 16, 17, 0.5)' },
          candles: { up: '#ff00ff', width: 2, font: 'Archivo' },
          timeScale: { zone: 'Europe/Berlin' },
        },
      },
    ],
  };

  it('leaves out the theme, the time zone and drawings, but not what someone picked', () => {
    const kept = JSON.parse(slim(JSON.stringify(layout), dark));
    expect(kept.timezone).toBeUndefined();
    expect(kept.charts[0]).toEqual({ id: 'a', symbol: 'binance:perp:BTC' });
    expect(kept.charts[1].rendererConfig).toEqual({ candles: { up: '#ff00ff', width: 2 } });
    // A zone chosen on purpose is part of the layout.
    const chosen = JSON.parse(slim(JSON.stringify({ ...layout, timezone: 'Asia/Tokyo' }), dark));
    expect(chosen.timezone).toBe('Asia/Tokyo');
  });

  it('opens with the asset from the address on the active chart', () => {
    const opened = open(JSON.stringify(layout), 'okx:perp:SOL')!;
    const state = JSON.parse(opened.state);
    expect(state.charts.map((c: { symbol: string }) => c.symbol)).toEqual([
      'binance:perp:BTC',
      'okx:perp:SOL',
    ]);
    expect(opened.charts).toEqual(['a', 'b']);
    expect(opened.crosshair).toBe(true);
    expect(state.sync).toEqual({ symbol: true });
  });

  it('tells which market was open, and which exchanges the rest of it needs', () => {
    const charts = [
      { id: 'a', symbol: 'okx:BTCUSDT.P' },
      { id: 'b', symbol: 'bybit:ETHUSDT.P', compare: [{ symbol: 'COINBASE:ETHUSD' }] },
    ];
    expect(contentsOf(JSON.stringify({ activeCellId: 'b', charts }))).toEqual({
      active: 'bybit:ETHUSDT.P',
      others: ['okx', 'coinbase'],
    });
    for (const saved of ['', '{', 'null', '5', '{}'])
      expect(contentsOf(saved)).toEqual({ active: null, others: [] });
  });

  it('refuses a damaged layout instead of breaking the page', () => {
    for (const saved of ['', '{', 'null', '5']) expect(open(saved, null)).toBeNull();
    expect(open('{}', 'binance:perp:BTC')).toEqual({ state: '{}', charts: [], crosshair: undefined });
  });
});

describe('axis labels', () => {
  it('keeps large numbers short', () => {
    expect(unitFor([1.5e9, 7e9, null])).toEqual({ scale: 1e9, name: 'B' });
    expect(unitFor([-3e6, 5])).toEqual({ scale: 1e6, name: 'M' });
    expect(unitFor([1_900])).toEqual({ scale: 1, name: '' });
    expect(unitFor([])).toEqual({ scale: 1, name: '' });
  });
  it('rounds steps to familiar numbers', () => {
    expect([1.2, 1.9, 3, 6, 9, 0.034, 47].map(niceStep)).toEqual([1, 2, 2.5, 5, 10, 0.025, 50]);
  });
  it('mixes colors for canvases, which do not know color-mix', () => {
    expect(mixHex('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mixHex('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(mixHex('#102030', '#304050', 0.5)).toBe('#203040');
  });
});
