// @vitest-environment jsdom
import { DAY, formatMoney, formatUsd, HOUR, MINUTE } from '@plumb/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { binName } from '../src/charts/histogram.tsx';
import { mixHex } from '../src/charts/ramp.ts';
import { labeled, linear, logTicks, nearest, niceTicks, timeTicks, treemap } from '../src/charts/scale.ts';
import { align, gapsIn } from '../src/charts/time-chart.tsx';
import { standing } from '../src/features/account/account.tsx';
import { liquidationSeries, liquidationWindow, payer, spanOf } from '../src/features/derivatives/figures.ts';
import { placeInHistory } from '../src/features/sentiment/cycle.tsx';
import { moodSentence } from '../src/features/sentiment/sentiment.tsx';
import { deviceName, safeNext } from '../src/lib/account.ts';
import { standout } from '../src/lib/pulse.ts';
import { searchAssets } from '../src/lib/search.ts';
import { asOf, intoBars, meanSeries, regroup, sumSeries, together } from '../src/lib/series.ts';
import { DEFAULT_SETTINGS, token, useSettings } from '../src/lib/settings.ts';
import { axisTimes, fromInput, toInput } from '../src/lib/time.ts';

afterEach(() => {
  useSettings.setState(DEFAULT_SETTINGS);
  vi.unstubAllEnvs();
});
const T0 = Date.UTC(2026, 2, 14, 9, 26);

describe('where to go after signing in', () => {
  it('stays inside the app', () => {
    expect(safeNext('/portfolio?x=1')).toBe('/portfolio?x=1');
    for (const next of [
      null,
      '',
      'portfolio',
      'https://evil.example/',
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example',
      'javascript:alert(1)',
    ])
      expect(safeNext(next)).toBe('/account');
  });
});

describe('device names', () => {
  it('tells browsers apart that carry each other’s names', () => {
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
    expect(deviceName(chrome)).toBe('Chrome on Windows');
    expect(deviceName(`${chrome} Edg/140.0`)).toBe('Edge on Windows');
    const iPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Mobile Safari/604.1';
    expect(deviceName(iPhone)).toBe('Safari on iPhone');
    expect(deviceName('Mozilla/5.0 (Linux; Android 16) Chrome/140.0 Mobile Safari/537.36')).toBe(
      'Chrome on Android',
    );
    expect(deviceName(null)).toBe('Unknown device');
  });
});

describe('search', () => {
  const all = [
    { base: 'SOL', name: 'Solana', rank: 5 },
    { base: 'SOLV', name: 'Solv Protocol', rank: 300 },
    { base: 'RSOL', name: 'Render Solutions', rank: 40 },
    { base: 'BTC', name: 'Bitcoin', rank: 1 },
    { base: 'WBTC', name: 'Wrapped Bitcoin', rank: 15 },
    { base: 'BCH', name: 'Bitcoin Cash', rank: 20 },
  ];
  const find = (q: string, limit = 10) => searchAssets(all, q, limit).map((a) => a.base);
  it('puts the best match first', () => {
    expect(find('sol')).toEqual(['SOL', 'SOLV', 'RSOL']);
    expect(find('bitcoin')).toEqual(['BTC', 'BCH', 'WBTC']);
    expect(find(' BCH ')).toEqual(['BCH']);
    expect(find('bitcoin', 1)).toEqual(['BTC']);
  });
  it('finds nothing for nothing', () => {
    expect(find('')).toEqual([]);
    expect(find('zzz')).toEqual([]);
  });
});

describe('series', () => {
  const s = (...points: [number, number][]) => points.map(([time, value]) => ({ time, value }));
  it('reads the last value known at the end of each bar', () => {
    expect(asOf(s([5, 1], [15, 2], [30, 3]), [0, 10, 20], 10)).toEqual([1, 2, 3]);
    expect(asOf(s([50, 1]), [0, 10], 10)).toEqual([null, null]);
  });
  it('adds up sources from where all of them have begun', () => {
    const [a, b] = [s([0, 1], [10, 2], [20, 3]), s([10, 10], [25, 20])];
    expect(sumSeries([a, b, []])).toEqual(s([10, 12], [20, 13], [25, 23]));
    expect(meanSeries([a, b])).toEqual(s([10, 6], [20, 6.5], [25, 11.5]));
    expect(sumSeries([[], []])).toEqual([]);
  });
  it('puts every source on the same times', () => {
    const [a, b] = together([{ points: s([0, 1], [10, 2]) }, { points: s([4, 7], [12, 8]) }, { points: [] }]);
    expect(a!.points.map((p) => p.time)).toEqual([4, 10, 12]);
    expect(b!.points).toEqual(s([4, 7], [10, 7], [12, 8]));
  });
  it('adds liquidations to the bars and buckets that contain them', () => {
    const buckets = [0, 5, 10, 15].map((m) => ({ time: m * MINUTE, long: 1, short: 2 }));
    expect(regroup(buckets, 10 * MINUTE)).toEqual([
      { time: 0, long: 2, short: 4 },
      { time: 10 * MINUTE, long: 2, short: 4 },
    ]);
    expect(buckets[0]).toEqual({ time: 0, long: 1, short: 2 });
    const bars = intoBars(buckets, [0, 15 * MINUTE, 30 * MINUTE], '15m');
    expect(bars).toEqual({ long: [3, 1, null], short: [6, 2, null] });
  });
});

describe('time', () => {
  it('fills a date field and reads it back, in both time zones', () => {
    for (const zone of ['America/New_York', 'Asia/Kolkata', 'UTC']) {
      vi.stubEnv('TZ', zone);
      for (const utc of [true, false]) expect(fromInput(toInput(T0, utc), utc)).toBe(T0);
    }
    expect(toInput(T0, true)).toBe('2026-03-14T09:26');
    expect(fromInput('', true)).toBeNull();
  });

  it('writes the date where a day begins', () => {
    useSettings.setState({ utc: true });
    const day = Date.UTC(2026, 2, 14);
    expect(axisTimes([day - 6 * HOUR, day, day + 6 * HOUR], DAY)).toEqual(['18:00', '14 Mar', '06:00']);
    expect(axisTimes([day, day + 30 * DAY], 60 * DAY)).toEqual(['14 Mar', '13 Apr']);
    expect(axisTimes([day, day + 92 * DAY], 300 * DAY)).toEqual(['Mar 2026', 'Jun 2026']);
  });

  it('marks round clock times, never more than there is room for', () => {
    const ticks = timeTicks(T0, T0 + 6 * HOUR, 7, true);
    expect(ticks).toHaveLength(6);
    expect(ticks.every((t) => t % HOUR === 0)).toBe(true);
    for (const span of [HOUR, DAY, 9 * DAY, 80 * DAY, 700 * DAY, 3_000 * DAY])
      for (const room of [1, 3, 6, 12]) {
        const found = timeTicks(T0, T0 + span, room, true);
        expect(found.length).toBeLessThanOrEqual(room);
        expect(found.every((t) => t >= T0 && t <= T0 + span)).toBe(true);
      }
    // Months have different lengths, and marks stay on their first day.
    const months = timeTicks(T0, T0 + 300 * DAY, 11, true);
    expect(months.every((t) => new Date(t).getUTCDate() === 1)).toBe(true);
    expect(timeTicks(T0, T0, 5, true)).toEqual([]);
  });
});

describe('scales', () => {
  it('finds round values without drifting', () => {
    expect(niceTicks(0, 1, 5)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(niceTicks(-3, 7, 5)).toEqual([-2, 0, 2, 4, 6]);
    expect(niceTicks(5, 5)).toEqual([5]);
    expect(niceTicks(Number.NaN, 5)).toEqual([]);
  });
  it('finds round values across several powers of ten', () => {
    expect(logTicks(2_800, 130_000, 6)).toEqual([5_000, 10_000, 20_000, 50_000, 100_000]);
    expect(logTicks(0.02, 900, 6)).toEqual([0.1, 1, 10, 100]);
    expect(logTicks(1, 1e12, 5)).toEqual([1, 1_000, 1e6, 1e9, 1e12]);
    expect(logTicks(2_000, 4_100, 5)).toEqual(niceTicks(2_000, 4_100, 5));
    expect(logTicks(0, 10)).toEqual([]);
  });
  it('never gives two ticks the same label', () => {
    const texts = (l: { text: string }[]) => l.map((t) => t.text);
    expect(texts(labeled([5_000, 10_000], formatUsd, formatMoney))).toEqual(['$5.00K', '$10.0K']);
    expect(texts(labeled([9_994, 9_996, 9_998], formatUsd, formatMoney))).toEqual([
      '$9,994.00',
      '$9,996.00',
      '$9,998.00',
    ]);
    const whole = (v: number) => String(Math.round(v));
    expect(labeled([1, 1.2, 1.4, 1.6], whole)).toEqual([
      { at: 1, text: '1' },
      { at: 1.6, text: '2' },
    ]);
  });
  it('finds the nearest value', () => {
    const xs = [0, 10, 20, 40];
    expect([-5, 4, 6, 29, 31, 99].map((x) => nearest(xs, x))).toEqual([0, 0, 1, 2, 3, 3]);
    expect(linear(0, 10, 100, 200)(5)).toBe(150);
    expect(linear(3, 3, 100, 200)(3)).toBe(150);
  });
});

describe('where a subscription stands', () => {
  const s = { plan: 'pro', status: 'active', currentPeriodEnd: T0, cancelAtPeriodEnd: false } as const;
  it('says when it renews or ends', () => {
    expect(standing(s, 'pro')).toBe('It renews on 14 Mar 2026.');
    expect(standing({ ...s, cancelAtPeriodEnd: true }, 'pro')).toBe('It ends on 14 Mar 2026.');
    expect(standing({ ...s, currentPeriodEnd: null }, 'pro')).toBe('It has no end date.');
  });
  it('says what a missing payment means, before and after the plan is lost', () => {
    expect(standing({ ...s, status: 'past_due' }, 'pro')).toContain('to keep the plan');
    expect(standing({ ...s, status: 'unpaid' }, 'free')).toContain('Your Pro plan is on hold');
    expect(standing({ ...s, status: 'canceled' }, 'free')).toBeNull();
    expect(standing(null, 'free')).toBeNull();
  });
});

describe('a place in history', () => {
  const since = Date.UTC(2018, 2, 4);
  it('is said from the nearer end', () => {
    expect(placeInHistory({ rank: 0.625, since })).toBe('Higher than on 62% of days since 2018');
    expect(placeInHistory({ rank: 0.29, since })).toBe('Lower than on 71% of days since 2018');
  });
  it('claims a record only when it is one', () => {
    expect(placeInHistory({ rank: 0.9996, since })).toBe('Higher than on 99% of days since 2018');
    expect(placeInHistory({ rank: 1, since })).toBe('The highest since 2018');
    expect(placeInHistory({ rank: 0, since })).toBe('The lowest since 2018');
  });
});

describe('headlines', () => {
  it('say how the mood compares with a week ago', () => {
    const week = (then: number, now: number) =>
      moodSentence([then, 0, 0, 0, 0, 0, 0, now].map((value, i) => ({ time: i * DAY, value })));
    expect(week(20, 40)).toBe('Traders are fearful, less so than a week ago');
    expect(week(44, 30)).toBe('Traders are fearful, more so than a week ago');
    expect(week(60, 80)).toBe('Traders are very greedy, more so than a week ago');
    expect(week(80, 60)).toBe('Traders are greedy, less so than a week ago');
    expect(week(20, 50)).toBe('Traders are undecided, less worried than a week ago');
    expect(week(70, 50)).toBe('Traders are undecided, less hopeful than a week ago');
    expect(week(40, 42)).toBe('Traders are fearful, much as they were a week ago');
    expect(moodSentence([{ time: 0, value: 10 }])).toBe('Traders are very fearful');
  });
  it('pick the most unusual event of the past hour, news aside', () => {
    const event = (
      id: string,
      minutesAgo: number,
      weight: number,
      kind: 'price-move' | 'news' = 'price-move',
    ) => ({
      id,
      time: T0 - minutesAgo * MINUTE,
      kind,
      base: 'BTC',
      title: id,
      detail: '',
      tone: 'neutral' as const,
      weight,
    });
    const events = [
      event('news', 1, 9, 'news'),
      event('small', 5, 1),
      event('big', 50, 3),
      event('old', 61, 8),
    ];
    expect(standout(events, T0)?.id).toBe('big');
    expect(standout(events.slice(0, 1), T0)).toBeNull();
  });
});

describe('colors for canvases', () => {
  it('come out the same after the build has shortened them', () => {
    const { style } = document.documentElement;
    style.setProperty('--long', '#ffffff');
    style.setProperty('--short', '#fff');
    expect(token('--long')).toBe('#ffffff');
    expect(token('--short')).toBe('#ffffff');
    expect(mixHex(token('--short'), '#000000', 0.5)).toBe('#808080');
  });
});

describe('treemap', () => {
  const values = [60, 25, 10, 3, 1, 1];
  const tiles = treemap(values, 300, 200);
  it('gives every value its share of the area', () => {
    for (const [i, t] of tiles.entries()) expect(t.w * t.h).toBeCloseTo((values[i]! / 100) * 300 * 200, 6);
  });
  it('fills the space without gaps, overlaps or slivers', () => {
    for (const [i, a] of tiles.entries()) {
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.x + a.w).toBeLessThanOrEqual(300 + 1e-6);
      expect(a.y + a.h).toBeLessThanOrEqual(200 + 1e-6);
      expect(Math.max(a.w / a.h, a.h / a.w)).toBeLessThan(5);
      for (const b of tiles.slice(i + 1)) {
        const wide = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const high = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        expect(Math.min(wide, high)).toBeLessThan(1e-6);
      }
    }
  });
  it('copes with nothing to show', () => {
    expect(treemap([], 300, 200)).toEqual([]);
    expect(treemap([0, 0], 300, 200)).toEqual([
      { x: 0, y: 0, w: 0, h: 0 },
      { x: 0, y: 0, w: 0, h: 0 },
    ]);
  });
});

describe('words for figures', () => {
  it('names the outer bins by their one edge', () => {
    const bins = [
      { from: -0.1, to: 0, count: 1 },
      { from: 0, to: 0.1, count: 2 },
      { from: 0.1, to: 0.2, count: 3 },
    ];
    const name = (i: number) => binName(bins, i, (v) => `${v * 100}%`);
    expect([0, 1, 2].map(name)).toEqual(['below 0%', '0% to 10%', '10% or more']);
  });

  it('claims only as much of a day of liquidations as was recorded', () => {
    useSettings.setState({ utc: true });
    const now = Date.UTC(2026, 2, 14, 12);
    /** Every quarter of an hour, unless `heard` says that nobody was listening. */
    const record = (heard: (hoursAgo: number) => boolean, since?: number) => ({
      data: Array.from({ length: 97 }, (_, i) => ({
        time: now - (96 - i) * 15 * MINUTE,
        long: 1,
        short: 2,
      })).filter((b) => heard((now - b.time) / HOUR)),
      via: 'test',
      asOf: now,
      since,
    });
    const said = (q: Parameters<typeof liquidationWindow>[0], hours: number, at = now) => {
      const w = liquidationWindow(q, hours, at)!;
      return [w.words, w.note, w.total];
    };
    const all = record(() => true);
    expect(said(all, 24)).toEqual(['in the last 24 hours', null, 97 * 3]);
    expect(said(all, 1)).toEqual(['in the last hour', null, 5 * 3]);

    const young = record((h) => h <= 3, now - 3 * HOUR);
    expect(said(young, 24)).toEqual(['since 09:00', 'since 09:00', 13 * 3]);
    expect(said(young, 1)).toEqual(['in the last hour', null, 5 * 3]);

    // Off for five hours of the day, and back twenty minutes ago.
    const later = now + 5 * MINUTE;
    const asleep = record((h) => h <= 0.25 || h > 5.25, now - 9 * DAY);
    expect(said(asleep, 24, later)).toEqual(['in 19h of recording', '19h recorded', 77 * 3]);
    expect(said(asleep, 4, later)).toEqual(['in 20m of recording', '20m recorded', 2 * 3]);
    expect(liquidationWindow(asleep, 24, later)!.whole).toBe(false);

    // A few minutes without a connection change nothing.
    expect(
      said(
        record((h) => h !== 7),
        24,
      ),
    ).toEqual(['in the last 24 hours', null, 96 * 3]);
    // Stopped half an hour ago.
    expect(
      said(
        record((h) => h > 0.5),
        1,
      ),
    ).toEqual(['in 30m of recording', '30m recorded', 2 * 3]);
    expect(
      said(
        record(() => false, now),
        24,
      ),
    ).toEqual(['since 12:00', 'since 12:00', 0]);
    expect(liquidationWindow(undefined, 24, now)).toBeNull();
  });

  it('leaves the hours that nobody recorded blank, not at zero', () => {
    const now = Date.UTC(2026, 2, 14, 12);
    const bucket = (time: number) => ({ time, long: 1, short: 2 });
    const times = [now - 2 * HOUR, now, now + 15 * MINUTE, now + HOUR];
    const q = { data: times.map(bucket), via: 'test', asOf: now };
    const series = liquidationSeries(q, HOUR, 5);
    expect(series[0]!.points).toEqual([
      { time: now - 3 * HOUR, value: Number.NaN },
      { time: now - 2 * HOUR, value: 2 },
      { time: now - HOUR, value: Number.NaN },
      { time: now, value: 4 },
      { time: now + HOUR, value: 2 },
    ]);
    expect(series[1]!.points.map((p) => p.value)).toEqual([Number.NaN, 1, Number.NaN, 2, 1]);
    expect(gapsIn(align(series))).toEqual([
      [0, 0],
      [2, 2],
    ]);
    expect(liquidationSeries(q, HOUR, 1)[0]!.points).toHaveLength(4);
    expect(liquidationSeries(undefined, HOUR, 24)[0]!.points).toEqual([]);
  });

  it('names the beginning of a record that is shorter than the range', () => {
    const now = Date.UTC(2026, 0, 20, 12);
    expect(spanOf('7d', now - 7 * DAY, now)).toEqual({
      over: 'over 7 days',
      within: 'in 7 days',
      ago: '7 days ago',
      short: '7d',
    });
    // Nothing is known yet, or an hour is missing at the start: not worth a word.
    expect(spanOf('24h', undefined, now).ago).toBe('24 hours ago');
    expect(spanOf('24h', now - 23 * HOUR, now).ago).toBe('24 hours ago');
    expect(spanOf('24h', now - 3 * HOUR, now)).toMatchObject({ within: 'since 09:00', ago: 'at 09:00' });
    expect(spanOf('30d', now - 5 * DAY, now)).toMatchObject({ over: 'since 15 Jan', ago: 'on 15 Jan' });
  });

  it('knows who pays funding, and when it is nobody', () => {
    expect([0.0001, -0.0001, 0.0000004, -0.0000004, 0].map(payer)).toEqual([
      'longs',
      'shorts',
      'nobody',
      'nobody',
      'nobody',
    ]);
  });
});
