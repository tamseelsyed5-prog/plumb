import { DAY, HOUR } from './timeframes.ts';

export interface ScheduledEvent {
  id: string;
  time: number;
  title: string;
  detail: string;
  kind: 'expiry' | 'funding' | 'close';
}

const lastFriday = (y: number, m: number): number => {
  const last = new Date(Date.UTC(y, m + 1, 0));
  return Date.UTC(y, m, last.getUTCDate() - ((last.getUTCDay() + 2) % 7));
};

/**
 * Market dates that follow fixed rules, so they need no calendar provider: option expiries (Fridays 08:00 UTC),
 * funding settlements (every 8 h) and period closes (00:00 UTC).
 */
export function upcomingEvents(now: number, horizonDays = 45): ScheduledEvent[] {
  const out: ScheduledEvent[] = [];
  const end = now + horizonDays * DAY;
  const funding = Math.floor(now / (8 * HOUR) + 1) * 8 * HOUR;
  out.push({
    id: `funding-${funding}`,
    time: funding,
    kind: 'funding',
    title: 'Funding settlement',
    detail: 'Eight-hour perpetual contracts pay or receive funding.',
  });

  const day0 = Math.floor(now / DAY) * DAY;
  for (let t = day0; t <= end; t += DAY) {
    const d = new Date(t);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    if (d.getUTCDay() === 5) {
      const monthly = t === lastFriday(y, m);
      const quarterly = monthly && m % 3 === 2;
      const time = t + 8 * HOUR;
      if (time > now) {
        out.push({
          id: `expiry-${time}`,
          time,
          kind: 'expiry',
          title: quarterly
            ? 'Quarterly options and futures expiry'
            : monthly
              ? 'Monthly options expiry'
              : 'Weekly options expiry',
          detail: quarterly
            ? 'Quarterly contracts settle; open interest usually resets.'
            : 'BTC and ETH options settle.',
        });
      }
    }
    if (t > now && d.getUTCDate() === 1) {
      const quarter = m % 3 === 0;
      out.push({
        id: `close-${t}`,
        time: t,
        kind: 'close',
        title: quarter ? 'Quarterly close' : 'Monthly close',
        detail: `The ${quarter ? 'quarterly' : 'monthly'} candle closes.`,
      });
    }
    if (t > now && d.getUTCDay() === 1)
      out.push({
        id: `week-${t}`,
        time: t,
        kind: 'close',
        title: 'Weekly close',
        detail: 'The weekly candle closes.',
      });
  }
  return out.sort((a, b) => a.time - b.time);
}
