import {
  type NativeIndicatorContext,
  type RendererLayerArgs,
  registerNativeIndicator,
  registerRendererLayer,
} from '@luxalgo/vela/plugin';
import { formatMoney, formatSize, unrealizedPnl } from '@plumb/core';
import { listDocs, useLibrary } from '../../../lib/library.ts';
import { getPaper } from '../../../lib/paper.ts';
import { onTheme, token } from '../../../lib/settings.ts';
import { useReplay } from '../state.ts';
import { instrumentOf } from './markets.ts';

/** Draws the person's own levels over the candles: paper positions and orders, and price alerts. */
export const DESK_LAYER = 'plumb.desk';

interface Line {
  price: number;
  color: string;
  text: string;
  dash?: boolean;
  /** Open profit in USD at a price, shown beside the label. */
  pnl?(price: number): number;
}
interface Payload {
  lines: Line[];
  paper: string;
  up: string;
  down: string;
  font: string;
}

function linesFor(base: string): Line[] {
  const c = (n: string) => token(`--${n}`);
  const account = getPaper();
  const out: Line[] = [];
  for (const d of listDocs('alert')) {
    const a = d.data;
    if (a.base === base && a.enabled && a.metric === 'price')
      out.push({ price: a.value, color: c('warn'), text: 'Alert', dash: true });
  }
  for (const o of account.orders) {
    if (o.base !== base) continue;
    out.push({
      price: o.price,
      color: c(o.side === 'buy' ? 'up' : 'down'),
      text: `${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.type} ${formatSize(o.quantity)}`,
      dash: true,
    });
  }
  const p = account.positions.find((x) => x.base === base);
  if (p) {
    out.push({ price: p.liquidation, color: c('down'), text: 'Liquidation', dash: true });
    if (p.stopLoss !== null) out.push({ price: p.stopLoss, color: c('down'), text: 'Stop loss', dash: true });
    if (p.takeProfit !== null)
      out.push({ price: p.takeProfit, color: c('up'), text: 'Take profit', dash: true });
    out.push({
      price: p.entry,
      color: c(p.side === 'long' ? 'up' : 'down'),
      text: `Paper ${p.side} ${formatSize(p.quantity)}`,
      pnl: (price) => unrealizedPnl(p, price),
    });
  }
  return out;
}

registerNativeIndicator({
  type: DESK_LAYER,
  title: 'My orders and alerts',
  paneHint: 'price',
  overlay: true,
  // The app's own menu switches it on and off, so the chart's legend and picker leave it out.
  legend: false,
  catalog: false,
  inputsSchema: () => [],
  defaultInputs: () => ({}),
  create: () => {
    let ctx: NativeIndicatorContext | null = null;
    let offs: (() => void)[] = [];
    const push = () => {
      const base = ctx && instrumentOf(ctx.symbol)?.base;
      ctx?.pushData({
        // They belong to today's price, which a replay does not show.
        lines: base && !useReplay.getState().active ? linesFor(base) : [],
        paper: token('--base'),
        up: token('--up'),
        down: token('--down'),
        font: getComputedStyle(document.body).fontFamily,
      } satisfies Payload);
    };
    const listen = () => {
      push();
      offs = [
        onTheme(push),
        useReplay.subscribe((s, prev) => {
          if (s.active !== prev.active) push();
        }),
        useLibrary.subscribe((s, prev) => {
          if (s.docs.alert !== prev.docs.alert || s.docs.paper !== prev.docs.paper) push();
        }),
      ];
    };
    const mute = () => {
      for (const off of offs) off();
      offs = [];
    };
    return {
      start(c) {
        ctx = c;
        listen();
      },
      onBars() {},
      onViewport() {},
      setInputs() {},
      suspend: mute,
      resume: listen,
      stop() {
        mute();
        ctx = null;
      },
    };
  },
});

registerRendererLayer({
  id: DESK_LAYER,
  placement: 'above-data',
  create: () => {
    let canvas: HTMLCanvasElement | null = null;
    return {
      mount(c) {
        canvas = c;
      },
      hasContent: (a) => ((a.data as Payload | undefined)?.lines.length ?? 0) > 0,
      render: (a) => canvas && paint(canvas, a),
    };
  },
});

const LABEL_H = 17;
function paint(canvas: HTMLCanvasElement, { data, coords, scale, bounds, bars }: RendererLayerArgs): void {
  const ctx = canvas.getContext('2d');
  const d = data as Payload | undefined;
  if (!ctx || !d) return;
  ctx.setTransform(coords.dpr, 0, 0, coords.dpr, 0, 0);
  ctx.clearRect(0, 0, coords.width, canvas.height);
  ctx.font = `500 11px ${d.font}`;
  ctx.textBaseline = 'middle';
  const last = bars[bars.length - 1]?.close;
  const top = bounds.top;
  const bottom = bounds.top + bounds.height;
  const placed: { x0: number; x1: number; y: number }[] = [];
  for (const l of d.lines) {
    const y = Math.round(coords.priceToY(l.price, scale, bounds)) + 0.5;
    if (y < top || y > bottom) continue;
    ctx.strokeStyle = l.color;
    ctx.lineWidth = 1;
    ctx.setLineDash(l.dash ? [5, 4] : []);
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(coords.width, y);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    const profit = l.pnl && last ? l.pnl(last) : null;
    const extra = profit === null ? '' : `  ${formatMoney(profit, { sign: true })}`;
    const w = ctx.measureText(l.text + extra).width + 12;
    // Labels stand on their line, so the line of the current price never strikes them through.
    const labelTop = y - LABEL_H < top ? y : y - LABEL_H;
    // The engine's mark keeps its corner. Labels that would cover each other move along the line.
    let x = y > bottom - 60 ? 54.5 : 8.5;
    for (const p of placed) if (Math.abs(p.y - labelTop) < LABEL_H && x < p.x1 && x + w > p.x0) x = p.x1 + 4;
    placed.push({ x0: x, x1: x + w, y: labelTop });
    ctx.fillStyle = d.paper;
    ctx.fillRect(x, labelTop, w, LABEL_H);
    ctx.strokeRect(x, labelTop, w, LABEL_H);
    const middle = labelTop + LABEL_H / 2 + 0.5;
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, x + 6, middle);
    if (profit !== null) {
      ctx.fillStyle = profit >= 0 ? d.up : d.down;
      ctx.fillText(extra, x + 6 + ctx.measureText(l.text).width, middle);
    }
  }
}
