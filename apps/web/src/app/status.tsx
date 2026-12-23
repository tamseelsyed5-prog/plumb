import { VENUE_NAMES } from '@plumb/core';
import { clsx } from 'clsx';
import { useEffect, useRef } from 'react';
import { DEMO } from '../config.ts';
import { reconnect, useMode, useStatus } from '../lib/feed.ts';
import { useSettings } from '../lib/settings.ts';
import { toast } from '../lib/toast.ts';
import { Button } from '../ui/button.tsx';
import { Popover, PopoverBody, PopoverClose, PopoverTrigger } from '../ui/overlay.tsx';

const STATE = { live: 'Live', connecting: 'Connecting', offline: 'Unreachable', idle: 'Not in use' } as const;

/** Where the numbers on screen come from. Simulated data is always labeled, on every page. */
export function DataStatus() {
  const mode = useMode();
  const venues = useStatus();
  const set = useSettings((s) => s.set);
  const demo = mode.mode === 'demo';
  const live = venues.filter((v) => v.state === 'live').length;
  const inUse = venues.filter((v) => v.state !== 'idle').length;
  const label =
    mode.mode === null
      ? 'Connecting'
      : demo
        ? 'Simulated data'
        : live === 0 && inUse > 0
          ? 'Reconnecting'
          : 'Live';
  const good = mode.mode === 'live' && live > 0;

  // Announce that live data is back once, and leave the switch to the person: it replaces everything on screen.
  const told = useRef(false);
  useEffect(() => {
    if (!mode.liveAvailable || told.current) return;
    told.current = true;
    toast('Live market data is available again', {
      duration: null,
      action: { label: 'Switch to live', run: reconnect },
    });
  }, [mode.liveAvailable]);

  return (
    <Popover>
      <PopoverTrigger
        className={clsx(
          'hit flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 font-medium text-xs hoverable:hover:bg-s2',
          demo && 'bg-s2',
        )}
      >
        <span
          className={clsx(
            'size-2 rounded-full',
            good ? 'bg-ink' : demo ? 'bg-warn' : 'animate-pulse bg-ink-3',
          )}
          aria-hidden="true"
        />
        {label}
      </PopoverTrigger>
      <PopoverBody align="end" className="w-80">
        <p className="font-medium">
          {demo
            ? 'These prices are simulated'
            : mode.mode === 'live'
              ? 'Live from the exchanges'
              : 'Connecting to the exchanges'}
        </p>
        <p className="mt-1 text-ink-2 text-sm">
          {demo
            ? DEMO
              ? 'This demo runs entirely in your browser. Prices start from real closes and then move at random.'
              : `${mode.reason ?? 'Simulated data is selected in Settings.'} Prices start from real closes and then move at random. Do not trade on them.`
            : (mode.reason ?? 'Prices stream straight from each exchange to your browser.')}
        </p>
        {!demo && venues.length > 0 && (
          <ul className="num mt-3 border-t text-sm">
            {venues.map((v) => (
              <li key={v.venue} className="flex items-center justify-between gap-3 border-b py-1.5">
                <span>{VENUE_NAMES[v.venue]}</span>
                <span
                  className={clsx('text-right', v.state === 'offline' ? 'text-down' : 'text-ink-2')}
                  title={v.error}
                >
                  {STATE[v.state]}
                  {v.state === 'live' && v.only && `, ${v.only === 'spot' ? 'spot' : 'futures'} only`}
                  {v.state === 'live' &&
                    v.messagesPerSecond > 0 &&
                    `, ${Math.round(v.messagesPerSecond)} msg/s`}
                </span>
              </li>
            ))}
          </ul>
        )}
        {!DEMO && (
          <PopoverClose asChild>
            <Button
              size="sm"
              className="mt-3"
              onClick={() => {
                if (!demo) set({ dataMode: 'demo' });
                else if (useSettings.getState().dataMode === 'demo') set({ dataMode: 'auto' });
                else reconnect();
              }}
            >
              {demo ? 'Try live data' : 'Use simulated data'}
            </Button>
          </PopoverClose>
        )}
      </PopoverBody>
    </Popover>
  );
}
