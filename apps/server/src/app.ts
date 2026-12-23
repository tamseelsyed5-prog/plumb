import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { IMAGE_ORIGINS, REST_HOSTS, SOCKET_ORIGINS } from '@plumb/feeds';
import { sql } from 'drizzle-orm';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { CLIENT_IP_HEADER } from './auth.ts';
import { type AppEnv, clientIp, fail } from './lib/http.ts';
import { logger } from './lib/log.ts';
import { admin } from './routes/admin.ts';
import { alerts } from './routes/alerts.ts';
import { billing } from './routes/billing.ts';
import { market, relay } from './routes/market.ts';
import { me } from './routes/me.ts';
import { sync } from './routes/sync.ts';
import type { Services } from './services.ts';

const KB = 1024;
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

const tooLarge = (kb: number) =>
  bodyLimit({
    maxSize: kb * KB,
    onError: () => fail(413, 'too-large', 'The request is too large.'),
  });

/**
 * Cookies travel with every request, including ones another site makes on someone's behalf. Changes are only
 * accepted when they come from our own pages. Programs send neither header, and carry nobody's cookies.
 */
const ownPagesOnly =
  (origin: string): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (!SAFE.has(c.req.method) && c.req.path !== '/api/billing/webhook') {
      const from = c.req.header('origin');
      const site = c.req.header('sec-fetch-site');
      if (from ? from !== origin : site !== undefined && site !== 'same-origin' && site !== 'none')
        fail(403, 'origin', 'This request came from another site.');
    }
    await next();
  };

export function createApp(services: Services): Hono<AppEnv> {
  const { env, auth } = services;
  const app = new Hono<AppEnv>();
  const ipOf = clientIp(env.TRUSTED_PROXIES);
  const https = env.PUBLIC_URL.startsWith('https:');

  app.onError((e, c) => {
    if (e instanceof HTTPException && typeof e.cause === 'string')
      return c.json({ error: { code: e.cause, message: e.message } }, e.status);
    if (e instanceof HTTPException) return e.getResponse();
    logger.error('Request failed', { method: c.req.method, path: c.req.path, error: e.stack ?? String(e) });
    return c.json({ error: { code: 'server', message: 'Something went wrong on the server.' } }, 500);
  });
  app.notFound((c) =>
    c.json({ error: { code: 'missing', message: 'There is nothing at this address.' } }, 404),
  );

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        // Charts and components set styles on elements. Scripts have no such exception.
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:', ...IMAGE_ORIGINS],
        connectSrc: ["'self'", ...REST_HOSTS.map((h) => `https://${h}`), ...SOCKET_ORIGINS],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      referrerPolicy: 'strict-origin-when-cross-origin',
      strictTransportSecurity: https && 'max-age=31536000',
      xFrameOptions: 'DENY',
      permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [], usb: [] },
      // Logos come from another host that does not opt in to stricter isolation.
      crossOriginResourcePolicy: 'same-origin',
      crossOriginOpenerPolicy: 'same-origin',
    }),
  );

  const api = new Hono<AppEnv>();
  api.use(async (c, next) => {
    c.set('services', services);
    c.set('ip', ipOf(c));
    await next();
    if (!c.res.headers.has('cache-control')) c.res.headers.set('cache-control', 'no-store');
  });
  api.get('/health', async (c) => {
    await services.db.execute(sql`select 1`);
    return c.json({ ok: true });
  });
  api.use(ownPagesOnly(env.PUBLIC_URL));
  api.on(['GET', 'POST'], '/auth/*', tooLarge(64), (c) => {
    const headers = new Headers(c.req.raw.headers);
    headers.set(CLIENT_IP_HEADER, c.get('ip'));
    return auth.handler(new Request(c.req.raw, { headers }));
  });
  api.use('/market/*', compress());
  api.use('/sync/*', tooLarge(6 * KB), compress());
  api.use('/:part{me|alerts|market|upstream|billing|admin}/*', tooLarge(256));
  api.route('/me', me);
  api.route('/sync', sync);
  api.route('/alerts', alerts);
  api.route('/market', market);
  api.route('/upstream', relay);
  api.route('/billing', billing);
  api.route('/admin', admin);
  api.all('*', (c) => c.notFound());
  app.route('/api', api);

  // ── The web app itself ────────────────────────────────────────────────

  if (existsSync(join(env.WEB_DIR, 'index.html'))) {
    app.use(
      '/assets/*',
      serveStatic({
        root: env.WEB_DIR,
        precompressed: true,
        // These names change with their content.
        onFound: (_, c) => c.header('cache-control', 'public, max-age=31536000, immutable'),
      }),
      async (c) => c.notFound(),
    );
    const fresh = (_: string, c: { header(k: string, v: string): void }) =>
      c.header('cache-control', 'no-cache');
    app.use(serveStatic({ root: env.WEB_DIR, precompressed: true, onFound: fresh }));
    // Every other address is a page of the app, unless it looks like a file. `/asset/QNT.STOCK` does not.
    app.get('*', async (c, next) => {
      if (/\.[a-z\d]{1,8}$/.test(c.req.path)) return c.notFound();
      return serveStatic<AppEnv>({
        root: env.WEB_DIR,
        path: 'index.html',
        precompressed: true,
        onFound: fresh,
      })(c, next);
    });
  }
  return app;
}
