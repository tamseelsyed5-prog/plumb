import type { PlanId } from './plans.ts';
import type { Role } from './roles.ts';

/**
 * Feature flags decide whether something is switched on at all. They are for releases and incidents, not for
 * selling: a flag that is off hides the feature from everyone, whatever they pay.
 */
export const FLAGS = {
  'paper-trading': { label: 'Paper trading', help: 'Simulated orders and positions.', default: true },
  options: { label: 'Options', help: 'Deribit open interest and max pain.', default: true },
  news: { label: 'News in Pulse', help: 'Headlines from RSS feeds.', default: true },
  backtest: { label: 'Strategy tester', help: 'The tester panel on the chart.', default: true },
  'book-heatmap': {
    label: 'Order book heatmap',
    help: 'Records depth while the chart is open.',
    default: true,
  },
  webhooks: {
    label: 'Webhook delivery',
    help: 'Stops outgoing webhooks without deleting them.',
    default: true,
  },
} as const satisfies Record<string, { label: string; help: string; default: boolean }>;
export type FlagKey = keyof typeof FLAGS;
export const FLAG_KEYS = Object.keys(FLAGS) as FlagKey[];

/** A stored override. With no targeting, `enabled` applies to everyone. */
export interface FlagRule {
  key: FlagKey;
  enabled: boolean;
  /** 0–100. Buckets are stable per user and flag, so raising it only ever adds people. */
  rolloutPct: number;
  /** When any of these lists has entries, only people who match one of them can get the flag. */
  roles: Role[];
  plans: PlanId[];
  userIds: string[];
}

export interface FlagSubject {
  /** `null` for a signed-out visitor. */
  userId: string | null;
  role: Role;
  plan: PlanId;
}

/** FNV-1a, spread over 0–99.99. Good enough for bucketing and identical on client and server. */
export function rolloutBucket(key: string, userId: string): number {
  let h = 0x811c9dc5;
  for (const c of `${key}:${userId}`) {
    h ^= c.codePointAt(0)!;
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) % 10_000) / 100;
}

export function evaluateFlag(key: FlagKey, rule: FlagRule | undefined, who: FlagSubject): boolean {
  if (!rule) return FLAGS[key].default;
  if (!rule.enabled) return false;
  if (who.userId && rule.userIds.includes(who.userId)) return true;
  const targeted = rule.roles.length > 0 || rule.plans.length > 0 || rule.userIds.length > 0;
  if (targeted && !rule.roles.includes(who.role) && !rule.plans.includes(who.plan)) return false;
  if (rule.rolloutPct >= 100) return true;
  // Signed-out visitors have no stable identity, so a partial rollout excludes them rather than flickering.
  return who.userId !== null && rolloutBucket(key, who.userId) < rule.rolloutPct;
}
