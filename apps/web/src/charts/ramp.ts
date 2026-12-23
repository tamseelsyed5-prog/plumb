import { token } from '../lib/settings.ts';

const hex = (c: string): [number, number, number] => {
  const n = Number.parseInt(c.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};

/** A solid color between two solid colors. For canvases, which cannot evaluate `color-mix()`. */
export function mixHex(a: string, b: string, share: number): string {
  const [x, y] = [hex(a), hex(b)];
  const channel = (v: number, i: number) => Math.round(v + (y[i]! - v) * share);
  return `#${x.map((v, i) => channel(v, i).toString(16).padStart(2, '0')).join('')}`;
}

/** 256 packed RGBA colors along the depth ramp, starting transparent. For writing straight into image data. */
export function depthLut(): Uint32Array {
  const stops = [1, 2, 3, 4, 5].map((i) => hex(token(`--depth-${i}`)));
  const out = new Uint32Array(256);
  for (let i = 1; i < 256; i++) {
    const t = (i / 255) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    const f = t - k;
    const [a, b] = [stops[k]!, stops[k + 1]!];
    const mix = (c: 0 | 1 | 2) => Math.round(a[c] + (b[c] - a[c]) * f);
    // The faintest levels fade in, so the background stays quiet.
    const alpha = Math.min(255, 40 + i * 9);
    out[i] = ((alpha << 24) | (mix(2) << 16) | (mix(1) << 8) | mix(0)) >>> 0;
  }
  return out;
}

export const RAMP_CSS =
  'linear-gradient(90deg, var(--base), var(--depth-1), var(--depth-2), var(--depth-3), var(--depth-4), var(--depth-5))';
