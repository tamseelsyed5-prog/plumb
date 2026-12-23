import { describe, expect, it } from 'vitest';
import {
  can,
  effectivePlan,
  evaluateFlag,
  FEATURE_KEYS,
  type FlagRule,
  isPlan,
  isRole,
  isRunning,
  LIMIT_KEYS,
  PAST_DUE_GRACE_MS,
  PLAN_IDS,
  PLANS,
  planFor,
  planForLimit,
  resolveAccess,
  SUBSCRIPTION_STATUSES,
  type Subscription,
  withinLimit,
} from '../src/index.ts';

const now = Date.UTC(2026, 11, 22);
const sub = (s: Partial<Subscription> = {}): Subscription => ({
  plan: 'pro',
  status: 'active',
  currentPeriodEnd: now + 1,
  cancelAtPeriodEnd: false,
  ...s,
});
const user = { id: 'u1', role: 'user' as const };

describe('plans', () => {
  it('each tier includes everything in the one below', () => {
    for (let i = 1; i < PLAN_IDS.length; i++) {
      const lower = PLANS[PLAN_IDS[i - 1]!];
      const upper = PLANS[PLAN_IDS[i]!];
      for (const f of lower.features) expect(upper.features).toContain(f);
      for (const l of LIMIT_KEYS)
        expect(upper.limits[l] ?? Number.POSITIVE_INFINITY).toBeGreaterThanOrEqual(
          lower.limits[l] ?? Number.POSITIVE_INFINITY,
        );
    }
  });

  it('points an upgrade prompt at the cheapest plan that is enough', () => {
    expect(planFor('alerts.derivatives').id).toBe('plus');
    expect(planFor('backtest').id).toBe('pro');
    expect(planForLimit('alerts', 5).id).toBe('free');
    expect(planForLimit('alerts', 6).id).toBe('plus');
    expect(planForLimit('alerts', 1e9).id).toBe('pro');
  });
});

describe('isRunning', () => {
  it('holds for as long as the payment company would still charge', () => {
    const of = (wanted: boolean) =>
      SUBSCRIPTION_STATUSES.filter((status) => isRunning({ status }) === wanted);
    expect(of(true)).toEqual(['trialing', 'active', 'past_due', 'unpaid', 'paused']);
    expect(of(false)).toEqual(['canceled', 'incomplete', 'incomplete_expired']);
  });
});

describe('effectivePlan', () => {
  it('keeps access through trials, grace periods and paid-up cancellations', () => {
    expect(effectivePlan(null, now)).toBe('free');
    expect(effectivePlan(sub(), now)).toBe('pro');
    expect(effectivePlan(sub({ status: 'trialing' }), now)).toBe('pro');
    expect(effectivePlan(sub({ status: 'past_due', currentPeriodEnd: now - 1 }), now)).toBe('pro');
    expect(effectivePlan(sub({ status: 'past_due', currentPeriodEnd: now - PAST_DUE_GRACE_MS }), now)).toBe(
      'free',
    );
    expect(effectivePlan(sub({ status: 'canceled' }), now)).toBe('pro');
    expect(effectivePlan(sub({ status: 'canceled', currentPeriodEnd: now }), now)).toBe('free');
  });

  it('denies every unpaid state', () => {
    for (const status of ['unpaid', 'paused', 'incomplete', 'incomplete_expired'] as const)
      expect(effectivePlan(sub({ status }), now)).toBe('free');
  });
});

describe('resolveAccess', () => {
  it('unlocks everything in open mode, for visitors too', () => {
    const a = resolveAccess({ billingMode: 'open', user: null, now });
    expect(Object.values(a.features).every(Boolean)).toBe(true);
    expect(Object.values(a.limits).every((l) => l === null)).toBe(true);
    expect(a.permissions).toEqual([]);
  });

  it('switching to subscriptions applies plan limits with no other change', () => {
    const free = resolveAccess({ billingMode: 'subscription', user, now });
    expect(Object.values(free.features).some(Boolean)).toBe(false);
    expect(free.limits.alerts).toBe(5);
    const pro = resolveAccess({ billingMode: 'subscription', user, subscription: sub(), now });
    expect(FEATURE_KEYS.every((f) => pro.features[f])).toBe(true);
  });

  it('keeps roles and plans independent', () => {
    const admin = resolveAccess({ billingMode: 'subscription', user: { id: 'a', role: 'admin' }, now });
    expect(admin.plan).toBe('free');
    expect(admin.features.backtest).toBe(false);
    expect(admin.permissions).toContain('flags:write');
    expect(
      resolveAccess({ billingMode: 'subscription', user, subscription: sub(), now }).permissions,
    ).toEqual([]);
  });

  it('withinLimit counts what exists', () => {
    const a = resolveAccess({ billingMode: 'subscription', user, now });
    expect(withinLimit(a, 'alerts', 4)).toBe(true);
    expect(withinLimit(a, 'alerts', 5)).toBe(false);
    expect(withinLimit(resolveAccess({ billingMode: 'open', user, now }), 'alerts', 1e6)).toBe(true);
  });

  it('survives JSON, because it is sent to the client', () => {
    const a = resolveAccess({ billingMode: 'subscription', user, now });
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
  });
});

describe('roles', () => {
  it('support can look but not change', () => {
    expect(can('support', 'users:read')).toBe(true);
    expect(can('support', 'users:write')).toBe(false);
    expect(can('user', 'users:read')).toBe(false);
    expect(can('admin', 'flags:write')).toBe(true);
  });

  it('guards reject unknown values', () => {
    expect(isRole('owner')).toBe(false);
    expect(isPlan('enterprise')).toBe(false);
  });
});

describe('flags', () => {
  const rule = (r: Partial<FlagRule> = {}): FlagRule => ({
    key: 'news',
    enabled: true,
    rolloutPct: 100,
    roles: [],
    plans: [],
    userIds: [],
    ...r,
  });
  const who = (userId: string | null, extra = {}) => ({
    userId,
    role: 'user' as const,
    plan: 'free' as const,
    ...extra,
  });

  it('falls back to the default and can be switched off for everyone', () => {
    expect(evaluateFlag('news', undefined, who(null))).toBe(true);
    expect(evaluateFlag('news', rule({ enabled: false, userIds: ['u1'] }), who('u1'))).toBe(false);
  });

  it('targets by role, plan or person', () => {
    const r = rule({ roles: ['admin'], userIds: ['vip'] });
    expect(evaluateFlag('news', r, who('u1'))).toBe(false);
    expect(evaluateFlag('news', r, who('u1', { role: 'admin' }))).toBe(true);
    expect(evaluateFlag('news', r, who('vip'))).toBe(true);
    expect(evaluateFlag('news', rule({ plans: ['pro'] }), who('u1', { plan: 'pro' }))).toBe(true);
  });

  it('rolls out to a stable, growing share', () => {
    const ids = Array.from({ length: 4000 }, (_, i) => `user-${i}`);
    const on = (pct: number) =>
      new Set(ids.filter((id) => evaluateFlag('news', rule({ rolloutPct: pct }), who(id))));
    const ten = on(10);
    const forty = on(40);
    expect(ten.size / ids.length).toBeCloseTo(0.1, 1);
    expect(forty.size / ids.length).toBeCloseTo(0.4, 1);
    expect([...ten].every((id) => forty.has(id))).toBe(true);
    expect(evaluateFlag('news', rule({ rolloutPct: 50 }), who(null))).toBe(false);
  });
});
