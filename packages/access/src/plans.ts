/**
 * What each plan includes. This file is the only place that ties features to plans: UI gates and API guards ask
 * for a feature or a limit by name and never mention a plan, so repackaging tiers is a change to this table.
 */

export const FEATURES = {
  'chart.liquidation-levels': {
    label: 'Liquidation levels',
    help: 'Where leveraged positions would be closed, on the chart and as a map.',
  },
  'chart.book-heatmap': {
    label: 'Order book heatmap',
    help: 'Resting orders recorded over time behind price.',
  },
  'derivatives.arbitrage': { label: 'Funding arbitrage', help: 'Widest funding gaps between exchanges.' },
  'alerts.derivatives': {
    label: 'Funding, open interest and liquidation alerts',
    help: 'Alerts on figures from the futures markets.',
  },
  'alerts.webhook': { label: 'Webhook alerts', help: 'Send alerts to your own endpoint.' },
  backtest: { label: 'Strategy tester', help: 'Run rule-based strategies over past candles.' },
  'export.csv': { label: 'CSV export', help: 'Download any table.' },
} as const;
export type FeatureKey = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as FeatureKey[];

export const LIMITS = {
  alerts: { label: 'Active alerts' },
  watchlists: { label: 'Watchlists' },
  portfolios: { label: 'Portfolios' },
  screens: { label: 'Saved screens' },
  chartPanes: { label: 'Charts per layout' },
} as const;
export type LimitKey = keyof typeof LIMITS;
export const LIMIT_KEYS = Object.keys(LIMITS) as LimitKey[];

/** Lowest to highest. Order matters: `planFor` returns the first plan that is enough. */
export const PLAN_IDS = ['free', 'plus', 'pro'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface Plan {
  id: PlanId;
  name: string;
  summary: string;
  features: readonly FeatureKey[];
  /** `null` means unlimited. */
  limits: Record<LimitKey, number | null>;
  /** Display price in whole US dollars. `null` until it has been decided; the billing provider owns the real amount. */
  price: { month: number; year: number } | null;
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Free',
    summary: 'Every market, live, with the full chart.',
    features: [],
    limits: { alerts: 5, watchlists: 2, portfolios: 1, screens: 2, chartPanes: 2 },
    price: { month: 0, year: 0 },
  },
  plus: {
    id: 'plus',
    name: 'Plus',
    summary: 'For trading derivatives every day.',
    features: ['chart.liquidation-levels', 'derivatives.arbitrage', 'alerts.derivatives', 'export.csv'],
    limits: { alerts: 50, watchlists: 20, portfolios: 5, screens: 20, chartPanes: 4 },
    price: null,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    summary: 'No limits, plus testing and automation.',
    features: FEATURE_KEYS,
    limits: { alerts: null, watchlists: null, portfolios: null, screens: null, chartPanes: null },
    price: null,
  },
};

export const isPlan = (v: unknown): v is PlanId => PLAN_IDS.includes(v as PlanId);

/** Cheapest plan that includes a feature, for upgrade prompts. */
export const planFor = (feature: FeatureKey): Plan =>
  PLANS[PLAN_IDS.find((p) => PLANS[p].features.includes(feature)) ?? 'pro'];

/** Cheapest plan that allows at least `count` of something. */
export const planForLimit = (limit: LimitKey, count: number): Plan =>
  PLANS[PLAN_IDS.find((p) => (PLANS[p].limits[limit] ?? Number.POSITIVE_INFINITY) >= count) ?? 'pro'];
