import { VENUES, type VenueId } from '@plumb/core';

/**
 * Saved layouts. The engine writes down everything, including what belongs elsewhere: colors of the theme of the
 * moment, the device's time zone, and drawings, which this app keeps by asset. Those are left out, so a layout made
 * in the dark opens in the light, and in another country.
 */
interface SavedChart {
  id: string;
  symbol?: string;
  drawings?: unknown;
  rendererConfig?: Record<string, unknown>;
}
interface SavedState {
  layout?: string;
  timezone?: string;
  activeCellId?: string;
  sync?: Record<string, unknown>;
  charts?: SavedChart[];
}

export interface Ambient {
  /** Colors and font of the current theme. */
  theme: readonly string[];
  zone: string;
}

const rgbPrefix = (hex: string): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},`;
};

/** Removes every value that only repeats the theme. What a person picked by hand stays. */
function withoutTheme(node: unknown, theme: ReadonlySet<string>, prefixes: readonly string[]): unknown {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (
      typeof v === 'string' &&
      (theme.has(v.toLowerCase()) || prefixes.some((p) => v.replaceAll(' ', '').startsWith(p)))
    )
      continue;
    const next = withoutTheme(v, theme, prefixes);
    if (next !== null && typeof next === 'object' && !Array.isArray(next) && !Object.keys(next).length)
      continue;
    out[k] = next;
  }
  return out;
}

export function slim(saved: string, ambient: Ambient): string {
  const s = JSON.parse(saved) as SavedState;
  const theme = new Set(ambient.theme.map((c) => c.toLowerCase()));
  const prefixes = ambient.theme.filter((c) => /^#[\da-f]{6}$/i.test(c)).map(rgbPrefix);
  if (s.timezone === ambient.zone) delete s.timezone;
  for (const c of s.charts ?? []) {
    delete c.drawings;
    if (c.rendererConfig) {
      c.rendererConfig = withoutTheme(c.rendererConfig, theme, prefixes) as Record<string, unknown>;
      // Follows the workspace's own zone.
      delete c.rendererConfig.timeScale;
    }
  }
  return JSON.stringify(s);
}

function read(saved: string): SavedState | null {
  try {
    const s = JSON.parse(saved) as SavedState | null;
    return s && typeof s === 'object' ? s : null;
  } catch {
    return null;
  }
}
const activeChart = (s: SavedState): SavedChart | undefined =>
  s.charts?.find((c) => c.id === s.activeCellId) ?? s.charts?.[0];

/** The market on the active chart of a layout, and the exchanges behind everything else on it. */
export function contentsOf(saved: string): { active: string | null; others: VenueId[] } {
  const s = read(saved);
  const chart = s && activeChart(s);
  const active = chart?.symbol ?? null;
  if (chart) delete chart.symbol;
  const rest = JSON.stringify(s?.charts ?? []).toLowerCase();
  return { active, others: VENUES.filter((v) => rest.includes(`"${v}:`)) };
}

/** Gets a layout ready to open, with the market from the address on the active chart. */
export function open(
  saved: string,
  symbol: string | null,
): { state: string; charts: string[]; crosshair: unknown } | null {
  const s = read(saved);
  if (!s) return null;
  const chart = activeChart(s);
  if (chart && symbol) chart.symbol = symbol;
  // The engine can only link crosshairs once its charts exist, so the caller switches this on later.
  const crosshair = s.sync?.crosshair;
  delete s.sync?.crosshair;
  return { state: JSON.stringify(s), charts: (s.charts ?? []).map((c) => c.id), crosshair };
}
