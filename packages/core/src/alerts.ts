import { formatFunding, formatPercent, formatUsd, formatUsdPrice } from './format.ts';
import { liquidationTotals } from './liquidations.ts';
import type { LiquidationBucket } from './types.ts';

const RSI_HINT = 'From 0 to 100. Under 30 the price has fallen fast, over 70 it has risen fast';

/** `from` says where a figure is read. Tickers and derivatives arrive on their own, the others are asked for. */
export const ALERT_METRICS = {
  price: { label: 'Price', unit: 'usd', from: 'tickers', hint: 'Last traded price' },
  change24h: {
    label: '24h change',
    unit: 'percent',
    from: 'tickers',
    hint: 'Price change over the last 24 hours',
  },
  volume24h: {
    label: '24h volume',
    unit: 'usd',
    from: 'tickers',
    hint: 'On the exchange the price comes from, over 24 hours',
  },
  rsi1h: { label: 'RSI (1h)', unit: 'index', from: 'technicals', hint: RSI_HINT },
  rsi4h: { label: 'RSI (4h)', unit: 'index', from: 'technicals', hint: RSI_HINT },
  rsi1d: { label: 'RSI (1d)', unit: 'index', from: 'technicals', hint: RSI_HINT },
  funding8h: {
    label: 'Funding (8h)',
    unit: 'funding',
    from: 'derivatives',
    hint: 'Average of all exchanges, weighted by open interest',
  },
  openInterest: {
    label: 'Open interest',
    unit: 'usd',
    from: 'derivatives',
    hint: 'Total of all exchanges',
  },
  liquidations1h: {
    label: 'Liquidations (1h)',
    unit: 'usd',
    from: 'liquidations',
    hint: 'Longs and shorts over the last hour',
  },
} as const;

export type AlertMetric = keyof typeof ALERT_METRICS;
type MetricSource = (typeof ALERT_METRICS)[AlertMetric]['from'];
type MetricsFrom<S extends MetricSource> = {
  [M in AlertMetric]: (typeof ALERT_METRICS)[M]['from'] extends S ? M : never;
}[AlertMetric];

export const comesFrom = <S extends MetricSource>(m: AlertMetric, source: S): m is MetricsFrom<S> =>
  ALERT_METRICS[m].from === source;
/** Plans can leave out alerts on futures figures. */
export const isAboutFutures = (m: AlertMetric): boolean =>
  comesFrom(m, 'derivatives') || comesFrom(m, 'liquidations');
/** A figure's name in the middle of a sentence: "open interest", but "RSI (4h)". */
export const metricName = (m: AlertMetric): string =>
  ALERT_METRICS[m].label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());

export type AlertCondition = 'crosses-above' | 'crosses-below' | 'crosses' | 'above' | 'below';

export const ALERT_CONDITIONS: Record<AlertCondition, string> = {
  'crosses-above': 'rises above',
  'crosses-below': 'falls below',
  crosses: 'crosses',
  above: 'is above',
  below: 'is below',
};

export interface AlertRule {
  id: string;
  base: string;
  metric: AlertMetric;
  condition: AlertCondition;
  /** In the metric's native unit; percentages and funding are fractions. */
  value: number;
  /** `once` disables the rule after it fires. */
  repeat: 'once' | 'every';
  /** Minimum time between two firings of a repeating rule. */
  cooldownMs: number;
  enabled: boolean;
  note?: string;
  webhookUrl?: string;
  createdAt: number;
  expiresAt: number | null;
  updatedAt: number;
}

/** What the evaluator remembers between readings. Kept apart from the rule so syncing never races with it. */
export interface AlertMemory {
  lastValue: number | null;
  lastFiredAt: number | null;
}

export interface AlertFiring {
  ruleId: string;
  base: string;
  metric: AlertMetric;
  condition: AlertCondition;
  threshold: number;
  value: number;
  time: number;
}

export function formatMetric(metric: AlertMetric, v: number): string {
  switch (ALERT_METRICS[metric].unit) {
    case 'percent':
      return formatPercent(v);
    case 'funding':
      return formatFunding(v);
    case 'index':
      return String(Number(v.toFixed(1)));
    default:
      return metric === 'price' ? formatUsdPrice(v) : formatUsd(v);
  }
}

export const describeAlert = (r: Pick<AlertRule, 'base' | 'metric' | 'condition' | 'value'>): string =>
  `${r.base} ${metricName(r.metric)} ${ALERT_CONDITIONS[r.condition]} ${formatMetric(r.metric, r.value)}`;

/** What to ask the record of liquidations for when an alert watches the last hour. */
export const LAST_HOUR = { interval: '5m', limit: 12 } as const;

/** Liquidations of the last hour. `atLeast` when a part of it was not recorded. */
export function readLastHour(buckets: readonly LiquidationBucket[]): { value: number; atLeast: boolean } {
  // The newest five minutes may have only just begun.
  return { value: liquidationTotals(buckets).total, atLeast: buckets.length < LAST_HOUR.limit - 1 };
}

/**
 * Evaluates one reading. Crossing conditions need a previous value, so a rule never fires on its first reading
 * just because the market is already past the level. `atLeast` says that the true figure may be higher, so nothing
 * is known about having fallen.
 */
export function evaluateAlert(
  rule: AlertRule,
  memory: AlertMemory,
  value: number,
  now: number,
  atLeast = false,
): { memory: AlertMemory; firing: AlertFiring | null } {
  if (!Number.isFinite(value)) return { memory, firing: null };
  const prev = memory.lastValue;
  const next: AlertMemory = { ...memory, lastValue: value };
  if (!rule.enabled || (rule.expiresAt !== null && now >= rule.expiresAt))
    return { memory: next, firing: null };

  const up = prev !== null && prev < rule.value && value >= rule.value;
  const down = !atLeast && prev !== null && prev > rule.value && value <= rule.value;
  const met =
    rule.condition === 'crosses-above'
      ? up
      : rule.condition === 'crosses-below'
        ? down
        : rule.condition === 'crosses'
          ? up || down
          : rule.condition === 'above'
            ? value > rule.value
            : !atLeast && value < rule.value;
  if (!met) return { memory: next, firing: null };
  if (memory.lastFiredAt !== null && (rule.repeat === 'once' || now - memory.lastFiredAt < rule.cooldownMs)) {
    return { memory: next, firing: null };
  }
  return {
    memory: { lastValue: value, lastFiredAt: now },
    firing: {
      ruleId: rule.id,
      base: rule.base,
      metric: rule.metric,
      condition: rule.condition,
      threshold: rule.value,
      value,
      time: now,
    },
  };
}
