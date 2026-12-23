import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REST_HOSTS } from '@plumb/feeds';
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readEnv, SETTINGS } from '../src/env.ts';
import { type AppEnv, clientIp, rateLimit } from '../src/lib/http.ts';
import { createTestServer, ORIGIN, type TestServer } from './support.ts';

let s: TestServer;
beforeAll(async () => {
  s = await createTestServer();
});
afterAll(() => s.close());
afterEach(() => vi.unstubAllGlobals());

describe('settings', () => {
  it('works with nothing set, and names every mistake at once', () => {
    expect(readEnv({})).toMatchObject({ PORT: 8787, BILLING_MODE: 'open', SIGN_UP: true, RELAY: true });
    const env = readEnv({ PUBLIC_URL: 'https://trade.example.com/', SMTP_URL: '' });
    expect([env.PUBLIC_URL, env.SMTP_URL]).toEqual(['https://trade.example.com', undefined]);
    expect(() => readEnv({ PORT: 'x', BILLING_MODE: 'free', AUTH_SECRET: 'short' })).toThrow(
      /PORT[\s\S]*AUTH_SECRET[\s\S]*BILLING_MODE/,
    );
  });
  it('insists on a secret in production', () => {
    expect(() => readEnv({ NODE_ENV: 'production' })).toThrow(/AUTH_SECRET is required/);
    expect(readEnv({ NODE_ENV: 'production', AUTH_SECRET: 'x'.repeat(32) }).NODE_ENV).toBe('production');
  });
  it('finds its folders when the one above has a space in its name', () => {
    const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'plumb-'))), 'plumb 2 ü');
    const server = join(root, 'apps/server');
    mkdirSync(join(server, 'src'), { recursive: true });
    cpSync(new URL('../src/env.ts', import.meta.url), join(server, 'src/env.ts'));
    symlinkSync(
      fileURLToPath(new URL('../node_modules', import.meta.url)),
      join(server, 'node_modules'),
      'junction',
    );
    const code = `import { readEnv } from './src/env.ts';
      const { DATA_DIR, WEB_DIR } = readEnv({});
      console.log(JSON.stringify([DATA_DIR, WEB_DIR]));`;
    const out = execFileSync(process.execPath, ['--input-type=module', '--eval', code], {
      cwd: server,
      encoding: 'utf8',
    });
    expect(JSON.parse(out)).toEqual([join(root, '.data'), join(root, 'apps/web/dist')]);
  });
  it('are all described in .env.example, and nothing else is', () => {
    const file = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8');
    const described = [...file.matchAll(/^#([A-Z_]+)=/gm)].map((m) => m[1]!);
    expect(described.toSorted()).toEqual([...SETTINGS, 'POSTGRES_PASSWORD'].toSorted());
  });
});

describe('accounts', () => {
  it('starts signed out with everything open', async () => {
    const { data } = await s.browser().get('/api/me');
    expect(data).toMatchObject({
      user: null,
      access: { billingMode: 'open', role: 'user', permissions: [] },
      signUp: true,
    });
    expect(data.access.features.backtest).toBe(true);
  });

  it('signs up, signs in and signs out', async () => {
    const who = await s.person();
    expect((await who.get('/api/me')).data.user).toMatchObject({
      id: who.id,
      email: who.email,
      role: 'user',
    });
    await who.post('/api/auth/sign-out');
    expect((await who.get('/api/me')).data.user).toBeNull();
    expect(
      (await who.post('/api/auth/sign-in/email', { email: who.email, password: 'wrong horse' })).status,
    ).toBe(401);
    expect(
      (await who.post('/api/auth/sign-in/email', { email: who.email, password: 'correct horse' })).status,
    ).toBe(200);
    expect((await who.get('/api/me')).data.user.id).toBe(who.id);
  });

  it('never takes a role from a request', async () => {
    const b = s.browser();
    const r = await b.post('/api/auth/sign-up/email', {
      email: 'sneaky@example.com',
      password: 'correct horse',
      name: 'Sneaky',
      role: 'admin',
    });
    expect(r.data.user?.role ?? 'user').toBe('user');
    await b.post('/api/auth/update-user', { role: 'admin' });
    expect((await b.get('/api/me')).data.access.role).toBe('user');
  });

  it('asks to confirm an address when mail works', async () => {
    const m = await createTestServer({ mail: true });
    try {
      const b = m.browser();
      await b.post('/api/auth/sign-up/email', {
        email: 'new@example.com',
        password: 'correct horse',
        name: 'New',
      });
      expect((await b.get('/api/me')).data.user).toBeNull();
      const link = /https?:\S+/.exec(m.mails[0]!.text)![0];
      expect(link.startsWith(`${ORIGIN}/api/auth/verify-email`)).toBe(true);
      await b.get(link.slice(ORIGIN.length));
      expect((await b.get('/api/me')).data.user.email).toBe('new@example.com');
    } finally {
      await m.close();
    }
  });

  it('can be closed to newcomers', async () => {
    const m = await createTestServer({ env: { SIGN_UP: 'off' } });
    try {
      const r = await m
        .browser()
        .post('/api/auth/sign-up/email', { email: 'x@example.com', password: 'correct horse', name: 'X' });
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect((await m.browser().get('/api/me')).data.signUp).toBe(false);
    } finally {
      await m.close();
    }
  });
});

describe('requests from elsewhere', () => {
  it('refuses changes made by another site', async () => {
    const who = await s.person();
    const evil = { origin: 'https://evil.example' };
    expect((await who.post('/api/sync', { cursor: 0, changes: [] }, evil)).status).toBe(403);
    expect((await who.post('/api/auth/sign-out', {}, evil)).status).toBe(403);
    expect((await who.get('/api/me')).data.user).not.toBeNull();
    const r = await s.app.request(`${ORIGIN}/api/sync`, {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(r.status).toBe(403);
  });

  it('refuses oversized requests', async () => {
    const who = await s.person();
    const r = await who.put('/api/alerts/devices', { endpoint: 'x'.repeat(300_000) });
    expect(r.status).toBe(413);
    expect(r.data.error.code).toBe('too-large');
  });

  it('answers unknown addresses and failures as JSON without details', async () => {
    expect((await s.browser().get('/api/nothing')).data).toEqual({
      error: { code: 'missing', message: 'There is nothing at this address.' },
    });
    const spy = vi.spyOn(s.access, 'of').mockRejectedValueOnce(new Error('secret detail'));
    const r = await s.browser().get('/api/me');
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.data)).not.toContain('secret');
  });

  it('believes forwarded addresses only from proxies it was told about', async () => {
    const ask = async (trusted: string[], from: string, forwarded?: string) => {
      const app = new Hono<AppEnv>().get('/', (c) => c.text(clientIp(trusted)(c)));
      const env = { incoming: { socket: { remoteAddress: from, remotePort: 1, remoteFamily: 'IPv4' } } };
      const headers: Record<string, string> = forwarded ? { 'x-forwarded-for': forwarded } : {};
      return (await app.request('/', { headers }, env)).text();
    };
    expect(await ask([], '203.0.113.9', '1.2.3.4')).toBe('203.0.113.9');
    expect(await ask(['10.0.0.0/8'], '10.1.2.3', '1.2.3.4')).toBe('1.2.3.4');
    // Whatever the client wrote before the first trusted hop stays unread.
    expect(await ask(['10.0.0.0/8'], '10.1.2.3', '6.6.6.6, 1.2.3.4, 10.9.9.9')).toBe('1.2.3.4');
    expect(await ask(['10.0.0.0/8'], '::ffff:10.1.2.3', '1.2.3.4')).toBe('1.2.3.4');
    expect(await ask(['10.0.0.0/8'], '10.1.2.3', 'not an address')).toBe('10.1.2.3');
  });

  it('slows down whoever asks too often, and only them', async () => {
    const app = new Hono<AppEnv>()
      .use(async (c, next) => {
        c.set('ip', c.req.header('x-ip')!);
        await next();
      })
      .use(rateLimit(60, 2))
      .get('/', (c) => c.text('ok'));
    const ask = (ip: string) => app.request('/', { headers: { 'x-ip': ip } });
    expect([(await ask('1.1.1.1')).status, (await ask('1.1.1.1')).status]).toEqual([200, 200]);
    const third = await ask('1.1.1.1');
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).toBe('1');
    expect((await ask('2.2.2.2')).status).toBe(200);
    // One customer's IPv6 network counts as one.
    await ask('2001:db8:1:2::1');
    await ask('2001:db8:1:2::2');
    expect((await ask('2001:db8:1:2::3')).status).toBe(429);
  });
});

describe('relay', () => {
  it('passes public market data through without anything about the visitor', async () => {
    const fetch = vi.fn(
      async (_url: string, _init: RequestInit) => new Response('{"ok":1}', { status: 200 }),
    );
    vi.stubGlobal('fetch', fetch);
    const who = await s.person();
    const r = await who.get('/api/upstream/www.okx.com/api/v5/public/open-interest?instType=SWAP');
    expect(r.data).toEqual({ ok: 1 });
    expect(r.headers.get('x-relay')).toBe('1');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://www.okx.com/api/v5/public/open-interest?instType=SWAP');
    expect(init.headers).toEqual({ accept: 'application/json' });
    expect(init.redirect).toBe('error');
  });

  it('reaches no other host, and changes nothing anywhere', async () => {
    const fetch = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetch);
    const b = s.browser();
    for (const path of [
      'localhost/x',
      '169.254.169.254/latest',
      'evil.example/x',
      'api.binance.com.evil.example/x',
      'api.binance.com@evil.example/x',
    ])
      expect((await b.get(`/api/upstream/${path}`)).status, path).toBe(404);
    expect((await b.post('/api/upstream/api.binance.com/api/v3/order', {})).status).toBe(405);
    expect((await b.post('/api/upstream/api.hyperliquid.xyz/exchange', {})).status).toBe(405);
    expect(fetch).not.toHaveBeenCalled();
    expect((await b.post('/api/upstream/api.hyperliquid.xyz/info', { type: 'meta' })).status).toBe(200);
  });

  it('passes a refusal on unchanged', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"msg":"restricted"}', { status: 451 }));
    const r = await s.browser().get('/api/upstream/api.binance.com/api/v3/ping?refused');
    expect([r.status, r.data.msg]).toEqual([451, 'restricted']);
  });

  it('can be switched off', async () => {
    const m = await createTestServer({ env: { RELAY: 'off' } });
    try {
      const r = await m.browser().get('/api/upstream/api.binance.com/api/v3/ping');
      expect(r.status).toBe(404);
      expect(r.headers.get('x-relay')).toBeNull();
    } finally {
      await m.close();
    }
  });
});

describe('the web app', () => {
  it('is served with caching and a strict policy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'plumb-web-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Plumb</title>');
    writeFileSync(join(dir, 'assets/app-abc.js'), 'export {}');
    writeFileSync(join(dir, 'sw.js'), '//');
    const m = await createTestServer({ env: { WEB_DIR: dir } });
    try {
      const b = m.browser();
      const page = await b.get('/derivatives/funding');
      expect(page.data).toContain('<title>Plumb</title>');
      expect(page.headers.get('cache-control')).toBe('no-cache');
      const policy = page.headers.get('content-security-policy')!;
      expect(policy).toContain("frame-ancestors 'none'");
      expect(policy).toContain("default-src 'self'");
      expect(policy).not.toContain('unsafe-eval');
      for (const h of REST_HOSTS) expect(policy).toContain(`https://${h}`);
      expect((await b.get('/assets/app-abc.js')).headers.get('cache-control')).toContain('immutable');
      expect((await b.get('/assets/missing.js')).status).toBe(404);
      expect((await b.get('/sw.js')).headers.get('cache-control')).toBe('no-cache');
      expect((await b.get('/missing.png')).status).toBe(404);
      // An asset with a dot in its name is not a file.
      expect((await b.get('/asset/QNT.STOCK')).data).toContain('<title>Plumb</title>');
      expect((await b.get('/..%2f..%2fetc/passwd')).data).toContain('Plumb');
    } finally {
      await m.close();
    }
  });
});
