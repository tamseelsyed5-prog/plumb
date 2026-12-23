import { randomUUID } from 'node:crypto';
import type { AlertRule } from '@plumb/core';
import type { DataSource, Emit, Topic } from '@plumb/feeds';
import { eq } from 'drizzle-orm';
import { Access } from '../src/access.ts';
import { AlertRunner } from '../src/alerts/runner.ts';
import { createApp } from '../src/app.ts';
import { createAuth } from '../src/auth.ts';
import type { BillingProvider } from '../src/billing/provider.ts';
import { openDatabase, tables } from '../src/db/index.ts';
import { readEnv } from '../src/env.ts';
import type { Mail } from '../src/lib/mail.ts';
import type { Post } from '../src/lib/outbound.ts';
import { createPusher } from '../src/lib/push.ts';
import { loadSecrets } from '../src/lib/secrets.ts';

export const ORIGIN = 'http://plumb.test';

/** Market data under the test's control. */
export class FakeSource implements DataSource {
  readonly mode = 'live' as const;
  private readonly listeners = new Map<string, Set<Emit>>();
  api = {
    liquidationHistory: async () => ({ data: [], via: 'test', asOf: 0 }),
  } as unknown as DataSource['api'];
  subscribe<T extends Topic>(topic: T, emit: Emit<T['type']>): () => void {
    const set = this.listeners.get(topic.type) ?? new Set();
    this.listeners.set(topic.type, set.add(emit as Emit));
    return () => set.delete(emit as Emit);
  }
  send(type: Topic['type'], payload: unknown): void {
    for (const l of this.listeners.get(type) ?? []) l(payload as never);
  }
  price(base: string, price: number): void {
    this.send('tickers', [{ base, kind: 'perp', price, change24h: 0, volume24h: 0 }]);
  }
  status = () => [];
  nudge = () => {};
  close = () => {};
}

export interface Sent {
  url: string;
  headers: Record<string, string | number>;
  body: string | Buffer;
}

/**
 * A database of its own for each test server. With `TEST_DATABASE_URL` set it is made on that PostgreSQL server
 * and dropped afterwards. Otherwise it lives in memory.
 */
async function openTestDatabase() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return { ...(await openDatabase({})), url: '' };
  const { default: pg } = await import('pg');
  const name = `plumb_test_${randomUUID().replaceAll('-', '')}`;
  const root = new pg.Client({ connectionString: url });
  await root.connect();
  await root.query(`create database ${name}`);
  const own = new URL(url);
  own.pathname = `/${name}`;
  const database = await openDatabase({ url: own.href });
  return {
    ...database,
    url: own.href,
    close: async () => {
      await database.close();
      await root.query(`drop database ${name} with (force)`);
      await root.end();
    },
  };
}

export async function createTestServer(
  o: { env?: Record<string, string>; billing?: BillingProvider; mail?: boolean } = {},
) {
  const env = readEnv({ NODE_ENV: 'test', PUBLIC_URL: ORIGIN, WEB_DIR: '/does-not-exist', ...o.env });
  const database = await openTestDatabase();
  const { db } = database;
  const mails: Mail[] = [];
  const mailer = {
    delivers: o.mail ?? false,
    send: async (m: Mail) => {
      mails.push(m);
    },
  };
  const secrets = await loadSecrets(db, env);
  const access = new Access(db, env);
  const auth = createAuth({ db, env, secret: secrets.auth, mailer });
  const source = new FakeSource();
  const sent: Sent[] = [];
  /** What the outside world answers. */
  const outside = { status: 200 as number | (() => number) };
  const post: Post = async (url, p) => {
    sent.push({ url, headers: p.headers, body: p.body });
    return { status: typeof outside.status === 'function' ? outside.status() : outside.status };
  };
  const pusher = createPusher({ db, keys: secrets.push, contact: 'mailto:test@example.com', post });
  const clock = { now: Date.now() };
  const newRunner = () =>
    new AlertRunner({
      db,
      source,
      accessOf: (id) => access.ofId(id),
      pusher,
      post,
      privateWebhooks: false,
      now: () => clock.now,
    });
  const runner = newRunner();
  const app = createApp({
    env,
    db,
    auth,
    access,
    source,
    runner,
    mailer,
    pusher,
    post,
    billing: o.billing ?? null,
    startedAt: Date.now(),
  });
  let people = 0;

  /** A browser: keeps cookies and says where it is. */
  const browser = () => {
    const jar = new Map<string, string>();
    const request = async (
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ) => {
      const res = await app.request(`${ORIGIN}${path}`, {
        method,
        headers: {
          origin: ORIGIN,
          ...(jar.size && { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }),
          ...(body !== undefined && { 'content-type': 'application/json' }),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(';');
        const at = pair!.indexOf('=');
        jar.set(pair!.slice(0, at), pair!.slice(at + 1));
      }
      const text = await res.text();
      const isJson = text !== '' && res.headers.get('content-type')?.includes('json');
      // biome-ignore lint/suspicious/noExplicitAny: tests look at whatever comes back.
      const data: any = isJson ? JSON.parse(text) : text;
      return { status: res.status, data, headers: res.headers };
    };
    return {
      get: (path: string, headers?: Record<string, string>) => request('GET', path, undefined, headers),
      post: (path: string, body: unknown = {}, headers?: Record<string, string>) =>
        request('POST', path, body, headers),
      put: (path: string, body: unknown) => request('PUT', path, body),
      patch: (path: string, body: unknown) => request('PATCH', path, body),
      delete: (path: string, body?: unknown) => request('DELETE', path, body),
    };
  };

  /** Someone new, signed in. */
  const person = async (role: 'user' | 'support' | 'admin' = 'user') => {
    const b = browser();
    const email = `person${++people}-${Math.random().toString(36).slice(2, 8)}@example.com`;
    const r = await b.post('/api/auth/sign-up/email', {
      email,
      password: 'correct horse',
      name: `Person ${people}`,
    });
    if (r.status !== 200) throw new Error(`Sign-up failed: ${JSON.stringify(r.data)}`);
    const id: string = r.data.user.id;
    if (role !== 'user') await db.update(tables.user).set({ role }).where(eq(tables.user.id, id));
    return { ...b, id, email };
  };

  return {
    app,
    /** Empty when the database lives in memory. */
    databaseUrl: database.url,
    env,
    db,
    access,
    source,
    runner,
    newRunner,
    clock,
    mails,
    sent,
    outside,
    browser,
    person,
    close: async () => {
      runner.stop();
      await database.close();
    },
  };
}
export type TestServer = Awaited<ReturnType<typeof createTestServer>>;

export const alertRule = (over: Partial<AlertRule> = {}): AlertRule => ({
  id: 'a1',
  base: 'BTC',
  metric: 'price',
  condition: 'crosses-above',
  value: 100,
  repeat: 'once',
  cooldownMs: 60_000,
  enabled: true,
  createdAt: 1_000,
  expiresAt: null,
  updatedAt: 1_000,
  ...over,
});

/** Work that finishes on its own time. */
export async function until(check: () => boolean | Promise<boolean>, what = 'it to happen'): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Gave up waiting for ${what}`);
}
