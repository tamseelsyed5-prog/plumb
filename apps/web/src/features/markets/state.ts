import {
  BUILTIN_SCREENS,
  COLUMN_PRESETS,
  COLUMNS,
  type NumericField,
  type Screen,
  type ScreenFilter,
} from '@plumb/core';
import type { Sort } from '../../ui/table.tsx';

export type AssetGroup = 'crypto' | 'other' | 'all';

/** Everything that shapes the table. It lives in the address, so any view can be shared or bookmarked. */
export interface MarketView {
  /** Watchlist id, or null for the whole market. */
  list: string | null;
  group: AssetGroup;
  sector: string | null;
  filters: ScreenFilter[];
  sort: Sort;
  preset: string;
}

export const DEFAULT_VIEW: MarketView = {
  list: null,
  group: 'crypto',
  sector: null,
  filters: [],
  sort: { id: 'rank', dir: 'asc' },
  preset: 'overview',
};

const isField = (v: string): v is NumericField => Object.hasOwn(COLUMNS, v);

export function readView(p: URLSearchParams): MarketView {
  const sort = p.get('sort') ?? '';
  const field = sort.replace(/^-/, '');
  const group = p.get('type');
  const preset = p.get('view');
  return {
    list: p.get('list'),
    group: group === 'other' || group === 'all' ? group : 'crypto',
    sector: p.get('sector'),
    filters: p.getAll('filter').flatMap((f): ScreenFilter[] => {
      const m = /^(\w+)([<>])(-?[\d.]+(?:e-?\d+)?)$/.exec(f);
      const value = Number(m?.[3]);
      return m && isField(m[1]!) && Number.isFinite(value)
        ? [{ field: m[1], op: m[2] === '>' ? 'gt' : 'lt', value }]
        : [];
    }),
    sort: isField(field) ? { id: field, dir: sort.startsWith('-') ? 'desc' : 'asc' } : DEFAULT_VIEW.sort,
    preset: COLUMN_PRESETS.some((c) => c.id === preset) ? preset! : 'overview',
  };
}

/** Only what differs from the default, so the plain page keeps a plain address. */
export function writeView(v: MarketView): URLSearchParams {
  const p = new URLSearchParams();
  if (v.list) p.set('list', v.list);
  if (v.group !== 'crypto') p.set('type', v.group);
  if (v.sector) p.set('sector', v.sector);
  for (const f of v.filters) p.append('filter', `${f.field}${f.op === 'gt' ? '>' : '<'}${f.value}`);
  if (v.sort.id !== 'rank' || v.sort.dir !== 'asc')
    p.set('sort', `${v.sort.dir === 'desc' ? '-' : ''}${v.sort.id}`);
  if (v.preset !== 'overview') p.set('view', v.preset);
  return p;
}

export const viewOfScreen = (s: Screen, v: MarketView): MarketView => ({
  ...v,
  filters: s.filters,
  sector: s.sector ?? null,
  sort: s.sort ? { id: s.sort.field, dir: s.sort.dir } : DEFAULT_VIEW.sort,
  preset: s.preset ?? v.preset,
});

export const screenOfView = (v: MarketView, id: string, name: string): Screen => ({
  id,
  name,
  filters: v.filters,
  sector: v.sector ?? undefined,
  sort: { field: v.sort.id as NumericField, dir: v.sort.dir },
  preset: v.preset,
});

/** The screen this view came from, if nothing has been changed since. */
export function matchScreen(v: MarketView, saved: readonly Screen[]): Screen | undefined {
  const key = (s: Pick<Screen, 'filters' | 'sector' | 'sort'>) =>
    JSON.stringify([
      s.filters.map((f) => [f.field, f.op, f.value]),
      s.sector ?? null,
      s.sort?.field,
      s.sort?.dir,
    ]);
  const now = key(screenOfView(v, '', ''));
  return [...BUILTIN_SCREENS, ...saved].find(
    (s) => key({ ...s, sort: s.sort ?? { field: 'rank', dir: 'asc' } }) === now,
  );
}

/** Filters are typed the way the column shows them: "5" means 5% for a percentage, "50M" means 50,000,000. */
export function parseFilterValue(field: NumericField, text: string): number | null {
  const m = /^([+-]?[\d.,]+)\s*([kmbt%]?)$/i.exec(text.trim().replace(/^\$/, ''));
  if (!m) return null;
  const n = Number(m[1]!.replaceAll(',', ''));
  if (!Number.isFinite(n)) return null;
  const { format } = COLUMNS[field];
  const unit = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[m[2]!.toLowerCase()] ?? 1;
  return format === 'percent' || format === 'share' || format === 'funding' ? n / 100 : n * unit;
}
