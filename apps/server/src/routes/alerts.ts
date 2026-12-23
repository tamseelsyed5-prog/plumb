import { type AlertRule, isWebhookUrl } from '@plumb/core';
import { and, desc, eq, gt } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { deliverWebhook, firingText } from '../alerts/webhook.ts';
import { tables } from '../db/index.ts';
import { type AppEnv, check, fail, rateLimit, readJson, requireEntitlement, signedIn } from '../lib/http.ts';

const { alertFiring, pushSubscription } = tables;
const MAX_DEVICES = 20;

const address = z
  .string()
  .max(1_000)
  .refine((v) => URL.canParse(v) && v.startsWith('https://'), 'must start with https://');
const Device = z.object({
  endpoint: address,
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

export const alerts = new Hono<AppEnv>()
  /** What fired while the app was closed. */
  .get('/firings', async (c) => {
    const { user } = await signedIn(c);
    const since = check(z.coerce.number().min(0).default(0), c.req.query('since'));
    const rows = await c
      .get('services')
      .db.select()
      .from(alertFiring)
      .where(and(eq(alertFiring.userId, user.id), gt(alertFiring.time, since)))
      .orderBy(desc(alertFiring.time))
      .limit(100);
    return c.json({ firings: rows.map(({ userId: _, ...r }) => r) });
  })
  .put('/devices', rateLimit(20, 20, 'account'), async (c) => {
    const { user } = await signedIn(c);
    const { db } = c.get('services');
    const { endpoint, keys } = await readJson(c, Device);
    const mine = await db
      .select({ endpoint: pushSubscription.endpoint })
      .from(pushSubscription)
      .where(eq(pushSubscription.userId, user.id));
    if (mine.length >= MAX_DEVICES && !mine.some((d) => d.endpoint === endpoint))
      fail(409, 'full', 'This account already sends notifications to 20 devices.');
    // A device belongs to whoever signed in on it last.
    await db
      .insert(pushSubscription)
      .values({ endpoint, ...keys, userId: user.id })
      .onConflictDoUpdate({ target: pushSubscription.endpoint, set: { ...keys, userId: user.id } });
    return c.json({ ok: true });
  })
  .delete('/devices', async (c) => {
    const { user } = await signedIn(c);
    const { endpoint } = await readJson(c, Device.pick({ endpoint: true }));
    await c
      .get('services')
      .db.delete(pushSubscription)
      .where(and(eq(pushSubscription.endpoint, endpoint), eq(pushSubscription.userId, user.id)));
    return c.json({ ok: true });
  })
  /** Lets someone see that notifications arrive before relying on them. */
  .post('/devices/test', rateLimit(6, 6, 'account'), async (c) => {
    const { user } = await signedIn(c);
    const sent = await c.get('services').pusher.send(user.id, {
      title: 'Notifications work',
      body: 'Alerts will look like this.',
      url: '/alerts',
      tag: 'test',
    });
    return c.json({ sent });
  })
  .post('/webhook/test', rateLimit(6, 6, 'account'), requireEntitlement('alerts.webhook'), async (c) => {
    const { access } = await signedIn(c);
    if (!access.flags.webhooks) fail(503, 'off', 'Webhooks are switched off at the moment.');
    const { url } = await readJson(
      c,
      z.object({ url: z.string().refine(isWebhookUrl, 'must start with https://') }),
    );
    const now = Date.now();
    const rule: AlertRule = {
      id: 'test',
      base: 'BTC',
      metric: 'price',
      condition: 'above',
      value: 100_000,
      repeat: 'once',
      cooldownMs: 0,
      enabled: true,
      note: 'This is a test',
      createdAt: now,
      expiresAt: null,
      updatedAt: now,
    };
    const value = 100_250;
    const { post, env } = c.get('services');
    const result = await deliverWebhook(
      url,
      {
        rule,
        firing: {
          ruleId: rule.id,
          base: rule.base,
          metric: rule.metric,
          condition: rule.condition,
          threshold: rule.value,
          value,
          time: now,
        },
        text: firingText(rule, value),
      },
      { post, allowPrivate: env.PRIVATE_WEBHOOKS, retryAfterMs: [] },
    );
    return c.json({ result });
  });
