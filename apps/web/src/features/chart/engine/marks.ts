import type { ChartCell } from '@luxalgo/vela/workspace';
import { DAY, formatPrice, formatSize, upcomingEvents } from '@plumb/core';
import { useLibrary } from '../../../lib/library.ts';
import { getPaper } from '../../../lib/paper.ts';
import { onTheme, token } from '../../../lib/settings.ts';
import { instrumentOf } from './markets.ts';

const PAST_DAYS = 400;
const AHEAD_DAYS = 95;

/** Small marks along the time axis: the person's paper trades and the monthly option expiries. Returns the cleanup. */
export function attachMarks(cell: ChartCell): () => void {
  const { chart } = cell;
  chart.marks.defineGroup({ id: 'paper', label: 'Paper trades' });
  chart.marks.defineGroup({ id: 'expiry', label: 'Option expiries' });
  let gone = false;
  const draw = () => {
    const base = gone ? undefined : instrumentOf(cell.symbol)?.base;
    if (!base) return;
    const fills = getPaper()
      .fills.filter((f) => f.base === base)
      .map((f) => ({
        id: `fill-${f.id}`,
        time: f.time,
        group: 'paper',
        glyph: { letter: f.side === 'buy' ? 'B' : 'S', color: token(f.side === 'buy' ? '--up' : '--down') },
        tooltip: `Paper trade: ${f.side === 'buy' ? 'bought' : 'sold'} ${formatSize(f.quantity)} at ${formatPrice(f.price)}`,
      }));
    const expiries = ['BTC', 'ETH'].includes(base)
      ? upcomingEvents(Date.now() - PAST_DAYS * DAY, PAST_DAYS + AHEAD_DAYS)
          .filter((e) => e.kind === 'expiry' && !e.title.startsWith('Weekly'))
          .map((e) => ({
            id: e.id,
            time: e.time,
            group: 'expiry',
            glyph: { letter: 'E', color: token('--line-strong') },
            title: e.title,
            tooltip: e.title,
            content: e.detail,
          }))
      : [];
    chart.marks.set([...expiries, ...fills]);
  };
  void chart.ready().then(draw);
  const offs = [
    chart.on('market:changed', draw),
    onTheme(draw),
    useLibrary.subscribe((s, prev) => {
      if (s.docs.paper !== prev.docs.paper) draw();
    }),
  ];
  return () => {
    gone = true;
    for (const off of offs) off();
  };
}
