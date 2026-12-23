import { isRunning, PLAN_IDS } from '@plumb/access';
import { Hono } from 'hono';
import { z } from 'zod';
import { applyBillingEvent } from '../billing/apply.ts';
import { type AppEnv, type Ctx, fail, readJson, signedIn } from '../lib/http.ts';
import { logger } from '../lib/log.ts';

const connected = (c: Ctx) =>
  c.get('services').billing ?? fail(501, 'no-billing', 'Paying is not possible on this server yet.');

export const billing = new Hono<AppEnv>()
  .get('/', async (c) => {
    const { billing: provider, access, env } = c.get('services');
    const { user } = await signedIn(c);
    const s = await access.subscriptionOf(user.id);
    return c.json({
      mode: env.BILLING_MODE,
      canPay: provider !== null,
      subscription: s && {
        plan: s.plan,
        status: s.status,
        currentPeriodEnd: s.currentPeriodEnd,
        cancelAtPeriodEnd: s.cancelAtPeriodEnd,
        /** Given by an administrator, so there is nothing to manage. */
        gift: s.provider === 'manual',
      },
    });
  })
  .post('/checkout', async (c) => {
    const { user } = await signedIn(c);
    const provider = connected(c);
    const { plan, interval } = await readJson(
      c,
      z.object({ plan: z.enum(PLAN_IDS).exclude(['free']), interval: z.enum(['month', 'year']) }),
    );
    const { access, env } = c.get('services');
    const s = await access.subscriptionOf(user.id);
    if (s?.provider === provider.id && isRunning(s))
      fail(409, 'subscribed', 'You already have a subscription. Change it under Payment and invoices.');
    const cancelUrl = `${env.PUBLIC_URL}/plans`;
    // The Plans page then waits for the payment company's message.
    const successUrl = `${cancelUrl}?checkout=done`;
    return c.json(await provider.checkout({ user, plan, interval, successUrl, cancelUrl }));
  })
  .post('/portal', async (c) => {
    const { user } = await signedIn(c);
    const provider = connected(c);
    const { access, env } = c.get('services');
    const s = await access.subscriptionOf(user.id);
    if (!s?.customerId || s.provider !== provider.id)
      fail(409, 'no-subscription', 'There is no subscription to manage.');
    return c.json(await provider.portal({ customerId: s.customerId, returnTo: `${env.PUBLIC_URL}/plans` }));
  })
  .post('/webhook', async (c) => {
    const provider = connected(c);
    const event = await provider.readWebhook(c.req.raw).catch((e: unknown) => {
      logger.warn('Billing event rejected', { error: String(e) });
      fail(400, 'invalid', 'This event could not be accepted.');
    });
    if (event) await applyBillingEvent(c.get('services').db, provider.id, event);
    return c.json({ received: true });
  });
