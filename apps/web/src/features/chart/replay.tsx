import { formatCompact } from '@plumb/core';
import { clsx } from 'clsx';
import { CalendarClock, Pause, Play, StepForward, X } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { useLatest } from '../../lib/hooks.ts';
import { formatTime, fromInput, toInput, useUtc, zoneName } from '../../lib/time.ts';
import { Button, IconButton } from '../../ui/button.tsx';
import { Input, Select } from '../../ui/controls.tsx';
import { useReplay } from './state.ts';
import type { Workspace } from './workspace.tsx';

/** Candles per second. */
const PACES = [0.5, 1, 2, 5, 10];

/** The controls of a replay, under the chart for as long as one runs. */
export function ReplayBar(props: { workspace: RefObject<Workspace | null>; compact?: boolean }) {
  return useReplay((s) => s.active) ? <Controls {...props} /> : null;
}

function Controls({ workspace, compact }: { workspace: RefObject<Workspace | null>; compact?: boolean }) {
  const { playing, time, remaining, intervalMs } = useReplay();
  const replay = () => workspace.current?.replay;
  // Going to another time can mean loading older candles. Playing waits for them.
  const going = useRef<Promise<void>>(undefined);
  const goTo = (from: number) => {
    going.current = replay()?.start({ from });
  };
  const play = async (pace = intervalMs) => {
    await going.current;
    replay()?.play(pace);
  };
  const paces = PACES.map((n) => ({ ms: 1_000 / n, label: compact ? `${n}/s` : `${n} a second` }));
  return (
    <section
      aria-label="Replay"
      className="flex h-11 shrink-0 items-center gap-1 border-t bg-paper px-2 lg:gap-2 lg:px-3 coarse:h-13"
    >
      {!compact && <h2 className="mr-1 font-medium text-sm">Replay</h2>}
      <Moment time={time} compact={compact} onOpen={() => replay()?.pause()} onPick={goTo} />
      <IconButton
        label={playing ? 'Pause' : 'Play'}
        side="top"
        onClick={() => (playing ? replay()?.pause() : void play())}
      >
        {playing ? <Pause size={16} /> : <Play size={16} />}
      </IconButton>
      <IconButton
        label="Next candle"
        side="top"
        onClick={() => {
          replay()?.pause();
          replay()?.step();
        }}
      >
        <StepForward size={16} />
      </IconButton>
      <Select
        compact
        aria-label="Candles per second"
        value={String(intervalMs)}
        onChange={(e) => {
          const ms = Number(e.target.value);
          if (playing) void play(ms);
          else useReplay.setState({ intervalMs: ms });
        }}
      >
        {paces.map((p) => (
          <option key={p.ms} value={p.ms}>
            {p.label}
          </option>
        ))}
      </Select>
      {!compact && (
        <span className="num ml-2 text-ink-3 text-xs">
          {remaining === 1 ? '1 candle' : `${formatCompact(remaining)} candles`} until now. Prices around the
          chart are live.
        </span>
      )}
      {compact ? (
        <IconButton label="End replay" side="top" className="ml-auto" onClick={() => replay()?.stop()}>
          <X size={16} />
        </IconButton>
      ) : (
        <Button size="sm" className="ml-auto" onClick={() => replay()?.stop()}>
          End replay
        </Button>
      )}
    </section>
  );
}

/** Long enough to finish typing a date, short enough to feel like an answer. */
const SETTLE_MS = 1_000;

/** Where the replay is. Choosing another date or time goes there. */
function Moment({
  time,
  compact,
  onOpen,
  onPick,
}: {
  time: number | null;
  compact?: boolean;
  onOpen(): void;
  onPick(time: number): void;
}) {
  const utc = useUtc();
  const [draft, setDraft] = useState<string | null>(null);
  const go = () => {
    const wanted = draft === null ? null : fromInput(draft, utc);
    setDraft(null);
    if (wanted !== null && wanted !== time) onPick(wanted);
  };
  const latest = useLatest(go);
  useEffect(() => {
    if (draft === null) return;
    const t = setTimeout(() => latest.current(), SETTLE_MS);
    return () => clearTimeout(t);
  }, [draft, latest]);
  return (
    <span className={clsx('relative', compact && 'min-w-0 flex-1')}>
      {/* A phone shows the platform's own picker, so the field itself can be a short line of text. */}
      {compact && (
        <span aria-hidden="true" className="num flex items-center gap-2 px-1 font-medium text-sm">
          <CalendarClock size={16} className="shrink-0 text-ink-2" />
          <span className="truncate">{time === null ? '–' : formatTime(time, 'moment')}</span>
        </span>
      )}
      <Input
        type="datetime-local"
        aria-label={`Replay time, ${zoneName(utc)}`}
        className={compact ? 'absolute inset-0 opacity-0' : 'num h-7.5! w-auto! coarse:h-10!'}
        value={draft ?? (time === null ? '' : toInput(time, utc))}
        max={toInput(Date.now(), utc)}
        onFocus={onOpen}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={go}
        onKeyDown={(e) => e.key === 'Enter' && go()}
      />
    </span>
  );
}
