import { registerWidgetAction, type WidgetContext } from '@luxalgo/vela/plugin';
import type { VelaWorkspace, WorkspaceWidgetContext } from '@luxalgo/vela/workspace';
import { formatTime } from '../../../lib/time.ts';
import { toast } from '../../../lib/toast.ts';
import { NO_REPLAY, useReplay } from '../state.ts';

/** How much of the picture stays when a replay starts from the button: enough to read, with room for what follows. */
const KEPT = 0.65;

// The engine gives every action in a workspace the workspace's own context.
const of = (ctx: WidgetContext) => ctx as WorkspaceWidgetContext;

registerWidgetAction({
  id: 'plumb.replay',
  target: 'topbar',
  align: 'left',
  mobile: 'menu',
  label: 'Replay',
  icon: 'replay',
  run(ctx) {
    const { replay, chart } = of(ctx);
    if (replay.state.active) return void replay.stop();
    const view = chart.getVisibleRange();
    if (view) void replay.start({ from: view.from + (view.to - view.from) * KEPT });
  },
});
registerWidgetAction({
  id: 'plumb.replay.here',
  target: 'context:body',
  label: 'Replay from here',
  order: -98,
  when: (ctx) => ctx.pointer?.time != null,
  run(ctx) {
    const from = ctx.pointer?.time;
    if (from != null) void of(ctx).replay.start({ from });
  },
});

/** Tells the rest of the page how a replay is going. Returns the cleanup. */
export function followReplay({ replay }: VelaWorkspace): () => void {
  const read = () => {
    const { active, playing, cursorTime, remaining, intervalMs } = replay.state;
    // Between two timeframes there is no cursor for a moment. The last one stands until then.
    useReplay.setState((s) =>
      active ? { active, playing, remaining, intervalMs, time: cursorTime ?? s.time } : NO_REPLAY,
    );
  };
  const offs = [
    replay.on('replay:start', ({ clamped, cursorTime }) => {
      read();
      if (clamped)
        toast('The history does not reach that far back', {
          detail: `The replay starts on ${formatTime(cursorTime, 'date')} instead.`,
        });
    }),
    replay.on('replay:step', read),
    replay.on('replay:play', read),
    replay.on('replay:pause', read),
    replay.on('replay:end', ({ reason }) => {
      read();
      if (reason === 'finished') toast('The replay has caught up with the present');
    }),
  ];
  return () => {
    for (const off of offs) off();
    useReplay.setState(NO_REPLAY);
  };
}
