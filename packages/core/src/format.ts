const MISSING = '–';
const MINUS = '−';
const SUB = '₀₁₂₃₄₅₆₇₈₉';

const formatters = new Map<string, Intl.NumberFormat>();
/** Intl.NumberFormat construction is ~100× the cost of a format call, so instances are cached. */
function nf(min: number, max: number): Intl.NumberFormat {
  const key = `${min}:${max}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
    formatters.set(key, f);
  }
  return f;
}

const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
const signed = (v: number, body: string, sign: boolean): string =>
  (v < 0 ? MINUS : sign && v > 0 ? '+' : '') + body;

/** Decimals that suit a price of this size, so 45,047.52 and 0.4213 both read naturally. */
export function priceDecimals(price: number): number {
  const a = Math.abs(price);
  if (a >= 1000) return 2;
  if (a >= 100) return 2;
  if (a >= 10) return 3;
  if (a >= 1) return 4;
  if (a >= 0.1) return 4;
  if (a >= 0.01) return 5;
  if (a >= 0.001) return 6;
  return 8;
}

/** Decimals implied by an exchange tick size: 0.1 → 1, 0.00001 → 5. */
export function tickDecimals(tick: number): number {
  if (!(tick > 0)) return 2;
  if (tick >= 1) return 0;
  return Math.min(12, Math.ceil(-Math.log10(tick) - 1e-9));
}

/**
 * Formats a price without a currency sign. Runs of leading zeros collapse to a subscript count
 * (0.0₅1984), because a table of tiny prices is otherwise unreadable.
 */
export function formatPrice(v: number | null | undefined, opts: { tick?: number } = {}): string {
  if (!finite(v)) return MISSING;
  const a = Math.abs(v);
  if (a !== 0 && a < 0.0001) {
    const exp = Math.floor(Math.log10(a));
    const zeros = -exp - 1;
    const digits = Math.round(a * 10 ** (zeros + 4));
    // Rounding 9.9996e-6 up yields 5 digits; that means one zero fewer.
    const [z, d] = digits >= 10_000 ? [zeros - 1, 1000] : [zeros, digits];
    const sub = String(z)
      .split('')
      .map((c) => SUB[Number(c)])
      .join('');
    return signed(v, `0.0${sub}${String(d).padStart(4, '0').replace(/0+$/, '') || '0'}`, false);
  }
  const d = opts.tick ? tickDecimals(opts.tick) : priceDecimals(v);
  return signed(v, nf(opts.tick ? d : Math.min(d, 2), d).format(a), false);
}

/** A price used as a round level, such as a strike or an axis label: whole numbers stay whole. */
export const formatLevel = (v: number | null | undefined): string =>
  finite(v) && Number.isInteger(v) && Math.abs(v) >= 10
    ? signed(v, nf(0, 0).format(Math.abs(v)), false)
    : formatPrice(v);

export const formatUsdPrice = (v: number | null | undefined): string => {
  if (!finite(v)) return MISSING;
  const p = formatPrice(Math.abs(v));
  return `${v < 0 ? MINUS : ''}$${p}`;
};

const UNITS: readonly [number, string][] = [
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
];

/** 1,234 → 1.23K. Three significant digits, which is all a glance can use. */
export function formatCompact(v: number | null | undefined, opts: { sign?: boolean } = {}): string {
  if (!finite(v)) return MISSING;
  const a = Math.abs(v);
  for (let i = 0; i < UNITS.length; i++) {
    const [scale, unit] = UNITS[i]!;
    if (a >= scale * 0.9995) {
      const n = a / scale;
      const d = n >= 99.95 ? 0 : n >= 9.995 ? 1 : 2;
      return signed(v, nf(d, d).format(n) + unit, opts.sign ?? false);
    }
  }
  const d = a >= 100 || a === 0 ? 0 : a >= 1 ? 2 : 4;
  return signed(v, nf(0, d).format(a), opts.sign ?? false);
}

export const formatUsd = (v: number | null | undefined, opts: { sign?: boolean } = {}): string => {
  if (!finite(v)) return MISSING;
  const a = Math.abs(v);
  // Nobody writes $4.5: below a hundred dollars, cents have two digits or none.
  const cents = a >= 0.01 && a < 99.995 && !Number.isInteger(a);
  return signed(v, `$${cents ? nf(2, 2).format(a) : formatCompact(a)}`, opts.sign ?? false);
};

/** Full-precision dollars for balances and tickets, where every cent matters. */
export const formatMoney = (v: number | null | undefined, opts: { sign?: boolean } = {}): string =>
  finite(v)
    ? signed(Math.abs(v) < 0.005 ? 0 : v, `$${nf(2, 2).format(Math.abs(v))}`, opts.sign ?? false)
    : MISSING;

/** Takes a fraction: 0.0213 → +2.13%. Values that round to zero lose their sign. */
export function formatPercent(
  v: number | null | undefined,
  opts: { sign?: boolean; digits?: number } = {},
): string {
  if (!finite(v)) return MISSING;
  const pct = v * 100;
  const a = Math.abs(pct);
  const d = opts.digits ?? (a >= 1000 ? 0 : a >= 100 ? 1 : 2);
  const body = nf(d, d).format(a);
  const isZero = Number(body.replaceAll(',', '')) === 0;
  return signed(isZero ? 0 : v, `${body}%`, opts.sign ?? true);
}

/** Funding needs four decimals: the usual 8-hour rate is 0.0100%. */
export const formatFunding = (v: number | null | undefined): string => formatPercent(v, { digits: 4 });

export function formatSize(v: number | null | undefined): string {
  if (!finite(v)) return MISSING;
  const a = Math.abs(v);
  if (a >= 1e6) return formatCompact(v);
  const d = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 3 : 4;
  return signed(v, nf(Math.min(d, 1), d).format(a), false);
}

/** An amount somebody owns or typed in: every digit that matters, and none that do not. */
export const formatQuantity = (v: number | null | undefined): string =>
  finite(v) ? signed(v, nf(0, Math.abs(v) >= 10_000 ? 2 : 8).format(Math.abs(v)), false) : MISSING;

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return MISSING;
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d >= 100) return `${d}d`;
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return m ? `${m}m` : `${s}s`;
}

export function formatAgo(time: number, now: number): string {
  const s = Math.max(0, Math.round((now - time) / 1000));
  if (s < 5) return 'now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}
