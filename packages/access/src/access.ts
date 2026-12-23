import { evaluateFlag, FLAG_KEYS, type FlagKey, type FlagRule } from './flags.ts';
import { FEATURE_KEYS, type FeatureKey, LIMIT_KEYS, type LimitKey, PLANS, type PlanId } from './plans.ts';
import { type Permission, permissionsOf, type Role } from './roles.ts';
import { effectivePlan, type Subscription } from './subscription.ts';

/** `open`: nothing is sold and nothing is locked. `subscription`: plans apply. */
export type BillingMode = 'open' | 'subscription';

/** Everything the UI and API need to decide what someone may do. Plain JSON, sent to the client by `/api/me`. */
export interface AccessSnapshot {
  billingMode: BillingMode;
  role: Role;
  plan: PlanId;
  permissions: readonly Permission[];
  features: Record<FeatureKey, boolean>;
  limits: Record<LimitKey, number | null>;
  flags: Record<FlagKey, boolean>;
}

export interface AccessInput {
  billingMode: BillingMode;
  user: { id: string; role: Role } | null;
  subscription?: Subscription | null;
  flagRules?: readonly FlagRule[];
  now: number;
}

const mapKeys = <K extends string, V>(keys: readonly K[], f: (k: K) => V): Record<K, V> =>
  Object.fromEntries(keys.map((k) => [k, f(k)])) as Record<K, V>;

export function resolveAccess(input: AccessInput): AccessSnapshot {
  const open = input.billingMode === 'open';
  const role = input.user?.role ?? 'user';
  const plan = effectivePlan(input.subscription, input.now);
  const rules = new Map(input.flagRules?.map((r) => [r.key, r]));
  const who = { userId: input.user?.id ?? null, role, plan };
  return {
    billingMode: input.billingMode,
    role,
    plan,
    permissions: permissionsOf(role),
    features: mapKeys(FEATURE_KEYS, (f) => open || PLANS[plan].features.includes(f)),
    limits: mapKeys(LIMIT_KEYS, (l) => (open ? null : PLANS[plan].limits[l])),
    flags: mapKeys(FLAG_KEYS, (f) => evaluateFlag(f, rules.get(f), who)),
  };
}

/** Whether one more item fits, given how many exist. */
export const withinLimit = (a: AccessSnapshot, limit: LimitKey, current: number): boolean => {
  const max = a.limits[limit];
  return max === null || current < max;
};
