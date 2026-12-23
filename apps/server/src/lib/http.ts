import { BlockList, isIP } from 'node:net';
import type { HttpBindings } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { AccessSnapshot, FeatureKey, Permission, Role } from '@plumb/access';
import type { Context, MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import type { Services } from '../services.ts';

export interface Viewer {
  user: { id: string; name: string; email: string; role: Role } | null;
  access: AccessSnapshot;
}
export type AppEnv = {
  Bindings: HttpBindings;
  Variables: { services: Services; ip: string; viewer?: Promise<Viewer> };
};
export type Ctx = Context<AppEnv>;

/** Ends the request with an error the app can show. `code` is for programs, `message` for people. */
export function fail(status: ContentfulStatusCode, code: string, message: string): never {
  throw new HTTPException(status, { message, cause: code });
}

// ── Who is asking ──────────────────────────────────────────────────────

/** Looked up once per request, and only when something needs to know. */
export function viewer(c: Ctx): Promise<Viewer> {
  const known = c.get('viewer');
  if (known) return known;
  const { auth, access } = c.get('services');
  const found = (async (): Promise<Viewer> => {
    const s = await auth.api.getSession({ headers: c.req.raw.headers });
    const user = s && { id: s.user.id, name: s.user.name, email: s.user.email, role: s.user.role as Role };
    return { user, access: await access.of(user) };
  })();
  c.set('viewer', found);
  return found;
}

export async function signedIn(c: Ctx) {
  const v = await viewer(c);
  if (!v.user) fail(401, 'signed-out', 'Sign in to do this.');
  return { ...v, user: v.user };
}

/** Staff only. */
export const requirePermission =
  (permission: Permission): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const { access } = await signedIn(c);
    if (!access.permissions.includes(permission)) fail(403, 'forbidden', 'Your account may not do this.');
    await next();
  };

/** Paid features. With `BILLING_MODE=open` everyone passes. */
export const requireEntitlement =
  (feature: FeatureKey): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    const { access } = await signedIn(c);
    if (!access.features[feature]) fail(402, 'plan', 'Your plan does not include this.');
    await next();
  };

// ── What they sent ─────────────────────────────────────────────────────

export async function readJson<T extends z.ZodType>(c: Ctx, schema: T): Promise<z.infer<T>> {
  const body = await c.req.json().catch(() => fail(400, 'invalid', 'The request is not valid JSON.'));
  return check(schema, body);
}
export function check<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const i = r.error.issues[0]!;
  fail(400, 'invalid', i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message);
}

// ── Where from ─────────────────────────────────────────────────────────

/**
 * The address of whoever is really asking. Forwarded addresses count only when they were added by a proxy we
 * were told to trust, because anyone can send that header.
 */
export function clientIp(trusted: readonly string[]): (c: Ctx) => string {
  const proxies = new BlockList();
  for (const t of trusted) {
    const [net, bits] = t.split('/');
    const family = isIP(net!) === 6 ? 'ipv6' : 'ipv4';
    if (bits) proxies.addSubnet(net!, Number(bits), family);
    else proxies.addAddress(net!, family);
  }
  const plain = (ip: string) => ip.replace(/^::ffff:(?=\d+\.)/, '');
  const isProxy = (ip: string) => isIP(ip) !== 0 && proxies.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
  return (c) => {
    let ip = '127.0.0.1';
    try {
      ip = plain(getConnInfo(c).remote.address ?? ip);
    } catch {
      // No socket: a test calling the app directly.
    }
    const chain =
      c.req
        .header('x-forwarded-for')
        ?.split(',')
        .map((s) => plain(s.trim())) ?? [];
    while (isProxy(ip) && chain.length) {
      const next = chain.pop()!;
      if (!isIP(next)) break;
      ip = next;
    }
    return ip;
  };
}

/** A shared network counts as one. Otherwise one IPv6 customer has more addresses than we can count. */
const network = (ip: string): string => (isIP(ip) === 6 ? ip.split(':').slice(0, 4).join(':') : ip);

/**
 * Allows bursts of `burst` requests, refilled at `perMinute`. Kept in memory, per process. Requests that need an
 * account count per account, because a whole office can share one address.
 */
export function rateLimit(
  perMinute: number,
  burst = perMinute,
  by: 'address' | 'account' = 'address',
): MiddlewareHandler<AppEnv> {
  const buckets = new Map<string, { left: number; at: number }>();
  const perMs = perMinute / 60_000;
  return async (c, next) => {
    const now = Date.now();
    const who = by === 'account' ? (await signedIn(c)).user.id : network(c.get('ip'));
    const b = buckets.get(who) ?? { left: burst, at: now };
    b.left = Math.min(burst, b.left + (now - b.at) * perMs);
    b.at = now;
    if (b.left < 1) {
      c.header('retry-after', String(Math.ceil((1 - b.left) / perMs / 1000)));
      fail(429, 'slow-down', 'Too many requests. Try again in a moment.');
    }
    b.left -= 1;
    // Move to the end, so the first entries are the ones not seen for longest.
    buckets.delete(who);
    buckets.set(who, b);
    if (buckets.size > 20_000) buckets.delete(buckets.keys().next().value!);
    await next();
  };
}
