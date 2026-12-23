import { createHmac } from 'node:crypto';
import type { SubscriptionStatus } from '@plumb/access';
import { DAY } from '@plumb/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BillingEvent, BillingProvider } from '../src/billing/provider.ts';
import { createTestServer, type TestServer } from './support.ts';

/** Stands in for a payment company: signed events, a checkout page and a customer portal. */
const SECRET = 'whsec_test';
const sign = (body: string) => createHmac('sha256', SECRET).update(body).digest('hex');
const fakePay: BillingProvider = {
  id: 'fakepay',
  checkout: async ({ user, plan, interval, successUrl }) => ({
    url: `https://pay.example/${user.id}/${plan}/${interval}?then=${successUrl}`,
  }),
  portal: async ({ customerId }) => ({ url: `https://pay.example/portal/${customerId}` }),
  readWebhook: async (request) => {
    const body = await request.text();
    if (request.headers.get('x-signature') !== sign(body)) throw new Error('bad signature');
    const event = JSON.parse(body) as BillingEvent & { type: string };
    return event.type === 'subscription' ? event : null;
  },
};

let s: TestServer;
beforeAll(async () => {
  s = await createTestServer({ env: { BILLING_MODE: 'subscription' }, billing: fakePay });
});
afterAll(() => s.close());

let n = 0;
const event = (userId: string, at: number, status: SubscriptionStatus, over: object = {}) => ({
  type: 'subscription',
  id: `evt_${++n}`,
  at,
  userId,
  customerId: `cus_${userId}`,
  externalId: 'sub_1',
  subscription: { plan: 'pro', status, currentPeriodEnd: Date.now() + 30 * DAY, cancelAtPeriodEnd: false },
  ...over,
});
const deliver = async (e: object, signature?: string) => {
  const body = JSON.stringify(e);
  const r = await s.app.request('http://plumb.test/api/billing/webhook', {
    method: 'POST',
    headers: { 'x-signature': signature ?? sign(body), 'content-type': 'application/json' },
    body,
  });
  return r.status;
};

describe('subscriptions', () => {
  it('turns a payment into access, and a cancellation back into the free plan', async () => {
    const who = await s.person();
    const access = async () => (await who.get('/api/me')).data.access;
    expect(await access()).toMatchObject({
      billingMode: 'subscription',
      plan: 'free',
      limits: { alerts: 5 },
    });
    expect((await access()).features.backtest).toBe(false);
    expect((await who.post('/api/alerts/webhook/test', { url: 'https://hooks.example/x' })).status).toBe(402);

    const checkout = await who.post('/api/billing/checkout', { plan: 'pro', interval: 'year' });
    expect(checkout.data.url).toMatch(
      new RegExp(`^https://pay\\.example/${who.id}/pro/year\\?then=http.*/plans\\?checkout=done$`),
    );
    expect((await who.post('/api/billing/checkout', { plan: 'free', interval: 'year' })).status).toBe(400);
    expect((await who.post('/api/billing/portal')).status).toBe(409);

    expect(await deliver(event(who.id, 1_000, 'active'))).toBe(200);
    expect(await access()).toMatchObject({
      plan: 'pro',
      limits: { alerts: null },
      features: { backtest: true },
    });
    expect((await who.post('/api/alerts/webhook/test', { url: 'https://hooks.example/x' })).status).toBe(200);
    expect((await who.post('/api/billing/portal')).data.url).toContain(`cus_${who.id}`);
    expect((await who.get('/api/billing')).data).toMatchObject({
      canPay: true,
      subscription: { plan: 'pro', status: 'active', gift: false, currentPeriodEnd: expect.any(Number) },
    });
    // Whoever pays already, even late, must not end up paying twice.
    for (const status of ['active', 'unpaid'] as const) {
      await deliver(event(who.id, 1_500, status));
      const again = await who.post('/api/billing/checkout', { plan: 'plus', interval: 'month' });
      expect([again.status, again.data.error.code]).toEqual([409, 'subscribed']);
    }

    // Canceled, but paid until the end of the period.
    await deliver(event(who.id, 2_000, 'canceled'));
    expect((await access()).plan).toBe('pro');
    await deliver(
      event(who.id, 3_000, 'canceled', {
        subscription: {
          plan: 'pro',
          status: 'canceled',
          currentPeriodEnd: Date.now() - 1,
          cancelAtPeriodEnd: true,
        },
      }),
    );
    expect((await access()).plan).toBe('free');
    expect((await who.post('/api/billing/checkout', { plan: 'plus', interval: 'month' })).status).toBe(200);
  });

  it('does not let an account disappear while its subscription goes on', async () => {
    const who = await s.person();
    await deliver(event(who.id, 1_000, 'past_due'));
    const leave = () => who.post('/api/auth/delete-user', { password: 'correct horse' });
    const refused = await leave();
    expect([refused.status, refused.data.code]).toEqual([409, 'SUBSCRIPTION_RUNNING']);
    expect(refused.data.message).toMatch(/^Cancel your subscription first/);
    expect((await who.get('/api/me')).data.user.id).toBe(who.id);
    // Canceled for the end of the period: it ends by itself.
    await deliver(
      event(who.id, 2_000, 'active', {
        subscription: {
          plan: 'pro',
          status: 'active',
          currentPeriodEnd: Date.now() + DAY,
          cancelAtPeriodEnd: true,
        },
      }),
    );
    expect((await leave()).status).toBe(200);
  });

  it('keeps the running plan when news about an earlier subscription arrives late', async () => {
    const who = await s.person();
    const plan = async () => (await who.get('/api/me')).data.access.plan;
    const of = (externalId: string, at: number, status: SubscriptionStatus) =>
      deliver(event(who.id, at, status, { externalId }));
    await of('sub_old', 1_000, 'active');
    await of('sub_old', 2_000, 'unpaid');
    expect(await plan()).toBe('free');
    await of('sub_new', 3_000, 'active');
    expect(await plan()).toBe('pro');
    await of('sub_old', 4_000, 'unpaid');
    await of('sub_old', 5_000, 'canceled');
    await of('sub_other', 6_000, 'incomplete');
    expect((await who.get('/api/billing')).data.subscription.status).toBe('active');
    expect(await plan()).toBe('pro');
    // Its own news still counts.
    await of('sub_new', 7_000, 'unpaid');
    expect(await plan()).toBe('free');
    // Still on hold, not gone, so the app goes on asking for a payment.
    const over = { plan: 'pro', status: 'canceled', currentPeriodEnd: 7_500, cancelAtPeriodEnd: false };
    await deliver(event(who.id, 8_000, 'canceled', { externalId: 'sub_old', subscription: over }));
    expect((await who.get('/api/billing')).data.subscription.status).toBe('unpaid');
  });

  it('ignores repeated and late events, and forged ones', async () => {
    const who = await s.person();
    const plan = async () => (await who.get('/api/me')).data.access.plan;
    const ended = event(who.id, 5_000, 'unpaid');
    await deliver(ended);
    // Sent earlier, arrived later.
    await deliver(event(who.id, 4_000, 'active'));
    expect(await plan()).toBe('free');
    const renewed = event(who.id, 6_000, 'active');
    await deliver(renewed);
    await deliver(ended);
    await deliver(renewed);
    expect(await plan()).toBe('pro');
    expect(await deliver(event(who.id, 9_000, 'canceled'), 'forged')).toBe(400);
    expect(await plan()).toBe('pro');
    expect(await deliver(event('someone-deleted', 1, 'active'))).toBe(200);
    expect(await deliver({ type: 'invoice', id: 'x' })).toBe(200);
  });

  it('says plainly when no payment company is connected', async () => {
    const m = await createTestServer({ env: { BILLING_MODE: 'subscription' } });
    try {
      const who = await m.person();
      expect((await who.get('/api/billing')).data.canPay).toBe(false);
      expect((await who.post('/api/billing/checkout', { plan: 'pro', interval: 'month' })).status).toBe(501);
    } finally {
      await m.close();
    }
  });
});

describe('administration', () => {
  it('opens each door only to roles that hold the key', async () => {
    const [user, support, admin, target] = [
      await s.person(),
      await s.person('support'),
      await s.person('admin'),
      await s.person(),
    ];
    const rule = { enabled: true, rolloutPct: 100, roles: [], plans: [], userIds: [] };
    const doors = [
      ['read users', (p: typeof user) => p.get('/api/admin/users'), [403, 200, 200]],
      ['read flags', (p: typeof user) => p.get('/api/admin/flags'), [403, 200, 200]],
      ['read system', (p: typeof user) => p.get('/api/admin/overview'), [403, 200, 200]],
      [
        'set role',
        (p: typeof user) => p.patch(`/api/admin/users/${target.id}/role`, { role: 'user' }),
        [403, 403, 200],
      ],
      [
        'set plan',
        (p: typeof user) => p.put(`/api/admin/users/${target.id}/plan`, { plan: 'plus', days: 30 }),
        [403, 403, 200],
      ],
      ['set flag', (p: typeof user) => p.put('/api/admin/flags/news', rule), [403, 403, 200]],
      ['reset flag', (p: typeof user) => p.delete('/api/admin/flags/news'), [403, 403, 200]],
      ['sign out', (p: typeof user) => p.post(`/api/admin/users/${target.id}/sign-out`), [403, 403, 200]],
    ] as const;
    for (const [name, open, expected] of doors) {
      const got = [];
      for (const p of [user, support, admin]) got.push((await open(p)).status);
      expect(got, name).toEqual(expected);
      expect((await open(s.browser() as never)).status, `${name}, signed out`).toBe(401);
    }
  });

  it('changes roles at once, but never your own', async () => {
    const [admin, other] = [await s.person('admin'), await s.person()];
    expect((await admin.patch(`/api/admin/users/${admin.id}/role`, { role: 'user' })).status).toBe(409);
    expect((await admin.patch(`/api/admin/users/${other.id}/role`, { role: 'emperor' })).status).toBe(400);
    expect((await admin.patch('/api/admin/users/nobody/role', { role: 'support' })).status).toBe(404);
    await admin.patch(`/api/admin/users/${other.id}/role`, { role: 'support' });
    expect((await other.get('/api/me')).data.access.permissions).toContain('users:read');
    await admin.post(`/api/admin/users/${other.id}/sign-out`);
    expect((await other.get('/api/me')).data.user).toBeNull();
    const { log } = (await admin.get('/api/admin/overview')).data;
    expect(log.slice(0, 2)).toMatchObject([
      { actor: admin.email, action: 'sign-out', target: other.email, detail: { devices: 1 } },
      { actor: admin.email, action: 'role', target: other.email, detail: { from: 'user', to: 'support' } },
    ]);
  });

  it('finds people, treating wildcards as text', async () => {
    const admin = await s.person('admin');
    const who = await s.person();
    const find = async (q: string) =>
      (await admin.get(`/api/admin/users?find=${encodeURIComponent(q)}`)).data.users;
    expect(await find(who.email.toUpperCase())).toMatchObject([{ id: who.id, role: 'user', plan: null }]);
    expect((await find(who.email))[0].lastSeen).toBeTruthy();
    expect(await find('%')).toEqual([]);
    const { users, more } = (await admin.get('/api/admin/users')).data;
    expect(users.length).toBeGreaterThan(3);
    expect(more).toBe(false);
  });

  it('gives plans away, but leaves paid ones alone', async () => {
    const [admin, who] = [await s.person('admin'), await s.person()];
    const give = (plan: string, days: number | null) =>
      admin.put(`/api/admin/users/${who.id}/plan`, { plan, days });
    // A payment that never went through does not count as paying.
    await deliver(event(who.id, 1_000, 'incomplete_expired'));
    expect((await give('plus', 14)).status).toBe(200);
    expect((await who.get('/api/me')).data.access.plan).toBe('plus');
    expect((await who.get('/api/billing')).data.subscription).toMatchObject({
      gift: true,
      cancelAtPeriodEnd: true,
    });
    await give('free', null);
    expect((await who.get('/api/me')).data.access.plan).toBe('free');
    await deliver(event(who.id, Date.now(), 'active'));
    expect((await give('free', null)).status).toBe(409);
    expect((await who.get('/api/me')).data.access.plan).toBe('pro');
  });

  it('switches features off for everyone, or on for some', async () => {
    const [admin, who] = [await s.person('admin'), await s.person()];
    const flag = async (p: { get: typeof who.get }) => (await p.get('/api/me')).data.access.flags.options;
    const rule = { enabled: false, rolloutPct: 100, roles: [], plans: [], userIds: [] };
    expect(await flag(who)).toBe(true);
    await admin.put('/api/admin/flags/options', rule);
    expect([await flag(who), await flag(s.browser())]).toEqual([false, false]);
    await admin.put('/api/admin/flags/options', { ...rule, enabled: true, roles: ['admin'] });
    expect([await flag(who), await flag(admin)]).toEqual([false, true]);
    await admin.delete('/api/admin/flags/options');
    expect(await flag(who)).toBe(true);
    expect((await admin.put('/api/admin/flags/nonsense', rule)).status).toBe(404);
    expect((await admin.put('/api/admin/flags/options', { ...rule, rolloutPct: 101 })).status).toBe(400);
  });
});
