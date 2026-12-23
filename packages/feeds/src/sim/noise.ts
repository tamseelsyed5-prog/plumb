import { DAY, hash32 } from '@plumb/core';

/** Uniform 0..1 from two integers. The same inputs always give the same number, which is the whole idea. */
export function rand(seed: number, i: number): number {
  let h = Math.imul(i ^ seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca77);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae3d);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const seedOf = (name: string): number => hash32(name) | 0;

/** Roughly bell-shaped value in −1..1. */
const bell = (seed: number, i: number) => rand(seed, i) + rand(seed ^ 0x5bd1e995, i) - 1;

/** Smooth noise in −1..1 that wanders with the given period. */
export function wander(seed: number, t: number, period: number): number {
  const x = t / period;
  const i = Math.floor(x);
  const u = x - i;
  const a = bell(seed, i);
  return a + (bell(seed, i + 1) - a) * u * u * (3 - 2 * u);
}

const RATIO = 2.6;
const FIRST_PERIOD = 1_300;
const OCTAVES = 19;
/** Octaves shorter than this many are scaled by the volatility regime. */
const SHORT_OCTAVES = 12;
const PERIODS = Array.from({ length: OCTAVES }, (_, k) => FIRST_PERIOD * RATIO ** k);
/** Amplitude ∝ √period gives increments whose spread grows with √time, like a random walk. */
const AMPLITUDES = PERIODS.map((p) => Math.sqrt(p / DAY));
/** Makes the standard deviation of one-day changes equal 1. Checked by a test. */
const SCALE = 1.283;

/**
 * A random walk that can be evaluated at any instant without stepping through the ones before it. It sums noise
 * at periods from about a second to over a year. Quiet and busy spells come from scaling the short ones.
 */
export class RandomWalk {
  private readonly seeds: number[];
  private readonly regime: number;

  constructor(name: string) {
    const seed = seedOf(name);
    this.seeds = PERIODS.map((_, k) => (Math.imul(seed, 31) + Math.imul(k + 1, 0x9e3779b1)) | 0);
    this.regime = seed ^ 0x2f0b4c47;
  }

  at(t: number): number {
    let short = 0;
    let long = 0;
    for (let k = 0; k < OCTAVES; k++) {
      // Shift each octave so their turning points never line up.
      const v = AMPLITUDES[k]! * wander(this.seeds[k]!, t + this.seeds[k]! * 1e-3 * PERIODS[k]!, PERIODS[k]!);
      if (k < SHORT_OCTAVES) short += v;
      else long += v;
    }
    const busy = wander(this.regime, t, 0.45 * DAY) + 0.6 * wander(this.regime ^ 77, t, 5 * DAY);
    return SCALE * (long + short * (1 + 0.75 * busy));
  }
}
