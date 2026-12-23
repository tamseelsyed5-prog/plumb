import type { ChartCell, VelaWorkspace } from '@luxalgo/vela/workspace';
import { getDoc, putDoc, removeDoc } from '../../../lib/library.ts';
import { instrumentOf } from './markets.ts';

const EMPTY = { version: 1, drawings: [] };
const SAVE_AFTER_MS = 400;

/**
 * Keeps drawings with their asset. A trend line on BTC is there again on every exchange, timeframe and layout,
 * and never shows up on ETH. Returns the cleanup.
 */
export function attachDrawings(ws: VelaWorkspace, cell: ChartCell): () => void {
  const { chart } = cell;
  const baseOf = (c: ChartCell) => instrumentOf(c.symbol)?.base;
  let shown: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Set while a stored document is being applied, so that applying it is not mistaken for an edit. */
  let loading = false;
  let gone = false;

  const load = () => {
    if (gone) return;
    shown = baseOf(cell);
    if (!shown) return;
    loading = true;
    chart.drawings.fromJSON(getDoc('drawing', shown)?.data.document ?? EMPTY);
    loading = false;
  };
  const save = () => {
    timer = undefined;
    const base = shown;
    if (!base) return;
    const document = chart.drawings.toJSON();
    if (document.drawings.length) putDoc('drawing', base, { base, document });
    else removeDoc('drawing', base);
    // Another chart in this layout may show the same asset.
    for (const c of ws.cells()) if (c !== cell && baseOf(c) === base) c.chart.drawings.fromJSON(document);
  };
  const edited = () => {
    if (loading) return;
    clearTimeout(timer);
    timer = setTimeout(save, SAVE_AFTER_MS);
  };

  for (const e of ['drawing:created', 'drawing:edited', 'drawing:removed', 'drawing:groups'] as const)
    chart.on(e, edited);
  chart.on('market:changed', ({ symbol, prev }) => {
    if (symbol === prev.symbol) return;
    if (timer) {
      // The old asset's drawings are gone from the chart by now. What was last saved for it stands.
      clearTimeout(timer);
      timer = undefined;
    }
    load();
  });
  void chart.ready().then(load);
  return () => {
    gone = true;
    if (timer) {
      clearTimeout(timer);
      save();
    }
  };
}
