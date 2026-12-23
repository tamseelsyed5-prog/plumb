import { describe, expect, it } from 'vitest';
import { bitcoinCycle, type CycleId, closesByDay, DAY, growthCurve } from '../src/index.ts';
import { barsFrom } from './helpers.ts';

const first = Date.UTC(2017, 7, 17);
const of = (closes: number[]) => bitcoinCycle({ first, closes });
const read = (closes: number[], id: CycleId) => of(closes).readings.find((r) => r.id === id);
const flat = (days: number, price = 100) => new Array<number>(days).fill(price);

describe('closesByDay', () => {
  it('fills the days an exchange left out with the price before them', () => {
    const [a, b, c] = barsFrom([10, 11, 12], { step: DAY });
    const bars = [a!, b!, { ...c!, time: c!.time + 2 * DAY }];
    expect(closesByDay(bars)).toEqual({ first: a!.time, closes: [10, 11, 11, 11, 12] });
    expect(closesByDay([])).toEqual({ first: 0, closes: [] });
  });
});

describe('bitcoinCycle', () => {
  it('measures the price in averages', () => {
    const closes = [...flat(2_000), 150];
    expect(read(closes, 'average200d')!.value).toBeCloseTo(150 / (100 + 50 / 200), 10);
    expect(read(closes, 'average2y')!.value).toBeCloseTo(150 / (100 + 50 / 730), 10);
    expect(read(closes, 'average200w')!.value).toBeCloseTo(150 / (100 + 50 / 1_400), 10);
  });

  it('compares the 111-day average with twice the 350-day average', () => {
    // Half a year at three times the price: the short average is all of it, the long one a part.
    const closes = [...flat(800, 100), ...flat(180, 300)];
    const long = (180 * 300 + 170 * 100) / 350;
    expect(read(closes, 'pi')!.value).toBeCloseTo(300 / (2 * long), 10);
    expect(of(closes).double350d.at(-1)).toBeCloseTo(2 * long, 8);
  });

  it('follows the published AHR999 formula', () => {
    const days = 900;
    const closes = Array.from({ length: days }, (_, i) => 4_000 * 1.002 ** i);
    const now = closes.at(-1)!;
    // The geometric mean of a steady growth is the price halfway.
    const cost = now / 1.002 ** 99.5;
    const age = (first + (days - 1) * DAY - Date.UTC(2009, 0, 3)) / DAY;
    const fair = 10 ** (5.84 * Math.log10(age) - 17.01);
    expect(growthCurve(first + (days - 1) * DAY)).toBeCloseTo(fair, 6);
    expect(read(closes, 'ahr999')!.value).toBeCloseTo((now / cost) * (now / fair), 6);
  });

  it('says on how many of the other days a reading was lower', () => {
    const rising = [...flat(1_000), 400];
    expect(read(rising, 'average200d')!.rank).toBe(1);
    const falling = [...flat(1_000), 25];
    expect(read(falling, 'average200d')!.rank).toBe(0);
    // A year up and then back to the average: about as often higher as lower.
    const wave = Array.from({ length: 3_201 }, (_, i) => 100 + 20 * Math.sin((i / 400) * 2 * Math.PI));
    expect(read(wave, 'average200d')!.rank).toBeGreaterThan(0.2);
    expect(read(wave, 'average200d')!.rank).toBeLessThan(0.8);
  });

  it('starts each reading once its average is complete', () => {
    const r = of(flat(3_000)).readings;
    expect(r.map((x) => (x.since - first) / DAY + 1)).toEqual([200, 730, 1_400, 350, 200]);
  });

  it('leaves out what a short history cannot tell', () => {
    // 1,500 days hold the 200-week average, but only 101 days of it.
    expect(of(flat(1_500)).readings.map((r) => r.id)).toEqual(['average200d', 'average2y', 'pi', 'ahr999']);
    expect(of(flat(300)).readings).toEqual([]);
    expect(of([]).readings).toEqual([]);
  });
});
