import { isAssetName } from '@plumb/core';
import { type ApiMethod, FeedError, HISTORY_INTERVALS, REST_HOSTS, TtlCache } from '@plumb/feeds';
import { Hono } from 'hono';
import { z } from 'zod';
import { type AppEnv, type Ctx, check, fail, rateLimit } from '../lib/http.ts';
import { liquidationHistory } from '../market/history.ts';

/** Seconds a cache in front of this server may keep each answer. */
const KEEP = {
  universe: 30,
  global: 60,
  derivatives: 10,
  technicals: 120,
  assetTechnicals: 120,
  liquidationHistory: 10,
  recentLiquidations: 5,
  options: 60,
  fearGreed: 900,
  dailyCloses: 900,
  news: 60,
} as const satisfies Partial<Record<ApiMethod, number>>;

const base = z.string().refine(isAssetName);
const cache = new TtlCache();

async function answer(c: Ctx, method: keyof typeof KEEP): Promise<unknown> {
  const { source, db } = c.get('services');
  const query = c.req.query();
  switch (method) {
    case 'options':
      return source.api.options(check(z.object({ base }), query));
    case 'dailyCloses':
      return source.api.dailyCloses(check(z.object({ base }), query));
    case 'assetTechnicals':
      return source.api.assetTechnicals(check(z.object({ base }), query));
    case 'fearGreed':
      return source.api.fearGreed(
        check(z.object({ days: z.coerce.number().int().min(1).max(3_000) }), query),
      );
    case 'liquidationHistory': {
      const q = check(
        z.object({
          base: base.or(z.literal('')).transform((v) => v || null),
          interval: z.enum(HISTORY_INTERVALS),
          limit: z.coerce.number().int().min(1).max(1_000),
        }),
        query,
      );
      return cache.get(JSON.stringify(q), 10_000, () => liquidationHistory(db, q));
    }
    default:
      return source.api[method]();
  }
}

/** Figures that are slow or rate-limited to gather, collected once here and shared by everyone. */
export const market = new Hono<AppEnv>().use(rateLimit(240, 120)).get('/:method', async (c) => {
  const method = c.req.param('method');
  if (!Object.hasOwn(KEEP, method)) return c.notFound();
  const name = method as keyof typeof KEEP;
  try {
    const result = await answer(c, name);
    c.header('cache-control', `public, max-age=${KEEP[name]}`);
    return c.json(result as object);
  } catch (e) {
    if (e instanceof FeedError || (e instanceof Error && !('getResponse' in e)))
      fail(502, 'upstream', e.message);
    throw e;
  }
});

// ── Relay ──────────────────────────────────────────────────────────────

const MAX_ANSWER = 8 * 1024 * 1024;
const RELAY_CACHE_MS = 2_000;
const MAX_QUESTION = 2_048;

/** Hyperliquid answers every question on one address, sent as JSON. */
const takesPost = (host: string, path: string) => host === 'api.hyperliquid.xyz' && path === '/info';

/**
 * Passes public market data through for browsers that an exchange does not let read its answers. Only the hosts
 * the app itself uses, only public endpoints: nothing about the visitor is sent along, and a refusal by the
 * exchange is passed on unchanged.
 */
export const relay = new Hono<AppEnv>().use(rateLimit(600, 200)).all('/:host/*', async (c) => {
  if (!c.get('services').env.RELAY) return c.notFound();
  const host = c.req.param('host');
  if (!(REST_HOSTS as readonly string[]).includes(host)) return c.notFound();
  const { pathname, search } = new URL(c.req.url);
  const path = pathname.slice(pathname.indexOf(`/${host}/`) + host.length + 1);
  const posting = c.req.method === 'POST' && takesPost(host, path);
  if (c.req.method !== 'GET' && !posting) fail(405, 'method', 'Only reading is possible here.');
  const question = posting ? await c.req.text() : undefined;
  if (question && question.length > MAX_QUESTION) fail(413, 'too-large', 'The request is too large.');

  const target = `https://${host}${path}${search}`;
  const got = await cache
    .get(`${target}|${question ?? ''}`, RELAY_CACHE_MS, async () => {
      const res = await fetch(target, {
        method: posting ? 'POST' : 'GET',
        headers: { accept: 'application/json', ...(posting && { 'content-type': 'application/json' }) },
        body: question,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      const body = await res.arrayBuffer();
      if (body.byteLength > MAX_ANSWER) throw new Error('The answer is too large');
      return { status: res.status, body, retryAfter: res.headers.get('retry-after') };
    })
    .catch((e: unknown) => fail(502, 'upstream', `${host}: ${e instanceof Error ? e.message : e}`));
  return new Response(got.body, {
    status: got.status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-relay': '1',
      ...(got.retryAfter && { 'retry-after': got.retryAfter }),
    },
  });
});
