import { DAY } from '@plumb/core';
import { useEffect, useState } from 'react';
import { useSettings } from './settings.ts';

const cache = new Map<string, Intl.DateTimeFormat>();
function dtf(style: keyof typeof STYLES, utc: boolean): Intl.DateTimeFormat {
  const key = `${style}${utc}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      ...STYLES[style],
      hourCycle: 'h23',
      timeZone: utc ? 'UTC' : undefined,
    });
    cache.set(key, f);
  }
  return f;
}

const STYLES = {
  time: { hour: '2-digit', minute: '2-digit' },
  seconds: { hour: '2-digit', minute: '2-digit', second: '2-digit' },
  day: { day: 'numeric', month: 'short' },
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  month: { month: 'short', year: 'numeric' },
  full: { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
  /** For moments that can be years ago. */
  moment: { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export const formatTime = (t: number, style: keyof typeof STYLES = 'time'): string =>
  dtf(style, useSettings.getState().utc).format(t);

/** How to write one moment out of many: with the hour, or with the year where they cover many months. */
export const styleFor = (span: number) => (span > 100 * DAY ? 'date' : 'full');

/** Labels for a time axis: clock times with the date where a day begins, then dates, then months. */
export function axisTimes(ticks: readonly number[], span: number): string[] {
  const step = ticks.length > 1 ? ticks[1]! - ticks[0]! : span;
  return ticks.map((t) => {
    if (step >= DAY * 0.9) return formatTime(t, span <= 200 * DAY ? 'day' : 'month');
    const clock = formatTime(t, 'time');
    return clock === '00:00' ? formatTime(t, 'day') : clock;
  });
}

/** The value a `datetime-local` field wants for a moment, in the time zone the app shows. */
export const toInput = (t: number, utc: boolean): string =>
  new Date(utc ? t : t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
export function fromInput(s: string, utc: boolean): number | null {
  const t = Date.parse(utc ? `${s}Z` : s);
  return Number.isFinite(t) ? t : null;
}

export const useUtc = (): boolean => useSettings((s) => s.utc);
export const zoneName = (utc: boolean): string =>
  utc
    ? 'UTC'
    : (Intl.DateTimeFormat('en-GB', { timeZoneName: 'short' })
        .formatToParts(new Date())
        .find((p) => p.type === 'timeZoneName')?.value ?? 'local time');

/** The current time, updated every `ms`. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
