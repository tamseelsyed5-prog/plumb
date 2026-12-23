import { FLAG_KEYS, FLAGS, type FlagKey, isRunning, PLAN_IDS, ROLES } from '@plumb/access';
import { and, count, desc, eq, gt, ilike, isNotNull, lt, max, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { type Query, tables } from '../db/index.ts';
import { type AppEnv, type Ctx, check, fail, readJson, requirePermission, signedIn } from '../lib/http.ts';

const {
  auditLog,
  featureFlag,
  liquidationBucket,
  pushSubscription,
  session,
  subscription,
  user,
  userDocument,
} = tables;
const PAGE = 50;
const DAY = 86_400_000;

async function record(c: Ctx, tx: Query, action: string, target: string, detail: Record<string, unknown>) {
  const { user: me } = await signedIn(c);
  await tx.insert(auditLog).values({ actor: me.email, action, target, detail });
}

export const admin = new Hono<AppEnv>()
  .get('/overview', requirePermission('system:read'), async (c) => {
    const { db, source, runner, startedAt, env } = c.get('services');
    const one = async (q: PromiseLike<{ n: number }[]>) => (await q)[0]?.n ?? 0;
    const n = { n: count() };
    const [users, recent, active, documents, devices, recorded, log] = await Promise.all([
      one(db.select(n).from(user)),
      one(
        db
          .select(n)
          .from(user)
          .where(gt(user.createdAt, new Date(Date.now() - 7 * DAY))),
      ),
      db
        .select({ n: sql<number>`count(distinct ${session.userId})::int` })
        .from(session)
        .where(gt(session.updatedAt, new Date(Date.now() - 7 * DAY)))
        .then((r) => r[0]?.n ?? 0),
      one(db.select(n).from(userDocument).where(isNotNull(userDocument.data))),
      one(db.select(n).from(pushSubscription)),
      db.select({ rows: count(), last: max(liquidationBucket.time) }).from(liquidationBucket),
      db.select().from(auditLog).orderBy(desc(auditLog.time)).limit(20),
    ]);
    return c.json({
      users: { total: users, newThisWeek: recent, activeThisWeek: active },
      documents,
      devices,
      alerts: { watched: runner.size, fired: runner.fired },
      venues: source.status(),
      liquidations: { buckets: recorded[0]?.rows ?? 0, last: recorded[0]?.last ?? null },
      server: {
        startedAt,
        memoryMb: Math.round(process.memoryUsage().rss / 1e6),
        node: process.version,
        database: env.DATABASE_URL ? 'PostgreSQL' : 'Built in',
        billingMode: env.BILLING_MODE,
      },
      log,
    });
  })

  // ── People ────────────────────────────────────────────────────────────

  .get('/users', requirePermission('users:read'), async (c) => {
    const { db } = c.get('services');
    const q = check(
      z.object({ find: z.string().max(100).optional(), before: z.coerce.number().optional() }),
      c.req.query(),
    );
    const like = q.find && `%${q.find.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        role: user.role,
        createdAt: user.createdAt,
        plan: subscription.plan,
        planStatus: subscription.status,
        planEnds: subscription.currentPeriodEnd,
        planBy: subscription.provider,
        lastSeen: sql<
          string | null
        >`(select max(${session.updatedAt}) from ${session} where ${session.userId} = ${user.id})`,
      })
      .from(user)
      .leftJoin(subscription, eq(subscription.userId, user.id))
      .where(
        and(
          like ? or(ilike(user.email, like), ilike(user.name, like)) : undefined,
          q.before ? lt(user.createdAt, new Date(q.before)) : undefined,
        ),
      )
      .orderBy(desc(user.createdAt))
      .limit(PAGE + 1);
    return c.json({
      users: rows.slice(0, PAGE).map((r) => ({ ...r, lastSeen: r.lastSeen ? new Date(r.lastSeen) : null })),
      more: rows.length > PAGE,
    });
  })
  .patch('/users/:id/role', requirePermission('users:write'), async (c) => {
    const { db } = c.get('services');
    const { user: me } = await signedIn(c);
    const id = c.req.param('id');
    // Otherwise the last administrator could lock everyone out with one click.
    if (id === me.id) fail(409, 'self', 'You cannot change your own role.');
    const { role } = await readJson(c, z.object({ role: z.enum(ROLES) }));
    await db.transaction(async (tx) => {
      const [before] = await tx
        .select({ role: user.role, email: user.email })
        .from(user)
        .where(eq(user.id, id));
      if (!before) fail(404, 'missing', 'That account no longer exists.');
      await tx.update(user).set({ role }).where(eq(user.id, id));
      await record(c, tx, 'role', before.email, { from: before.role, to: role });
    });
    return c.json({ ok: true });
  })
  .post('/users/:id/sign-out', requirePermission('users:write'), async (c) => {
    const { db } = c.get('services');
    const id = c.req.param('id');
    await db.transaction(async (tx) => {
      const [who] = await tx.select({ email: user.email }).from(user).where(eq(user.id, id));
      if (!who) fail(404, 'missing', 'That account no longer exists.');
      const ended = await tx.delete(session).where(eq(session.userId, id)).returning({ id: session.id });
      await record(c, tx, 'sign-out', who.email, { devices: ended.length });
    });
    return c.json({ ok: true });
  })
  /** Gives a plan without a payment, or takes one back. A paid plan is left to the payment company. */
  .put('/users/:id/plan', requirePermission('billing:write'), async (c) => {
    const { db } = c.get('services');
    const id = c.req.param('id');
    const { plan, days } = await readJson(
      c,
      z.object({ plan: z.enum(PLAN_IDS), days: z.number().int().min(1).max(3_650).nullable() }),
    );
    await db.transaction(async (tx) => {
      const [who] = await tx.select({ email: user.email }).from(user).where(eq(user.id, id));
      if (!who) fail(404, 'missing', 'That account no longer exists.');
      const [now] = await tx.select().from(subscription).where(eq(subscription.userId, id));
      if (now && now.provider !== 'manual' && isRunning(now))
        fail(409, 'paid', 'This account pays for its plan. Change it with the payment provider.');
      if (plan === 'free') await tx.delete(subscription).where(eq(subscription.userId, id));
      else {
        const values = {
          plan,
          // A gift that ends is one that has been canceled from the start.
          status: days === null ? ('active' as const) : ('canceled' as const),
          currentPeriodEnd: days === null ? null : new Date(Date.now() + days * DAY),
          cancelAtPeriodEnd: days !== null,
          provider: 'manual',
          customerId: null,
          externalId: null,
          asOf: new Date(),
        };
        await tx
          .insert(subscription)
          .values({ userId: id, ...values })
          .onConflictDoUpdate({ target: subscription.userId, set: values });
      }
      await record(c, tx, 'plan', who.email, { plan, days });
    });
    return c.json({ ok: true });
  })

  // ── Feature flags ─────────────────────────────────────────────────────

  .get('/flags', requirePermission('flags:read'), async (c) => {
    const rules = new Map((await c.get('services').db.select().from(featureFlag)).map((r) => [r.key, r]));
    return c.json({ flags: FLAG_KEYS.map((key) => ({ key, ...FLAGS[key], rule: rules.get(key) ?? null })) });
  })
  .put('/flags/:key', requirePermission('flags:write'), async (c) => {
    const { db, access } = c.get('services');
    const key = flagKey(c);
    const rule = await readJson(
      c,
      z.object({
        enabled: z.boolean(),
        rolloutPct: z.number().min(0).max(100),
        roles: z.array(z.enum(ROLES)).max(10),
        plans: z.array(z.enum(PLAN_IDS)).max(10),
        userIds: z.array(z.string().max(64)).max(1_000),
      }),
    );
    await db.transaction(async (tx) => {
      const values = { ...rule, updatedAt: new Date() };
      await tx
        .insert(featureFlag)
        .values({ key, ...values })
        .onConflictDoUpdate({ target: featureFlag.key, set: values });
      await record(c, tx, 'flag', key, { ...rule, userIds: rule.userIds.length });
    });
    access.forgetFlags();
    return c.json({ ok: true });
  })
  .delete('/flags/:key', requirePermission('flags:write'), async (c) => {
    const { db, access } = c.get('services');
    const key = flagKey(c);
    await db.transaction(async (tx) => {
      await tx.delete(featureFlag).where(eq(featureFlag.key, key));
      await record(c, tx, 'flag', key, { reset: true });
    });
    access.forgetFlags();
    return c.json({ ok: true });
  });

function flagKey(c: Ctx): FlagKey {
  const key = c.req.param('key') as FlagKey;
  return FLAG_KEYS.includes(key) ? key : fail(404, 'missing', 'There is no flag with that name.');
}
