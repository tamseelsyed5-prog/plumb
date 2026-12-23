import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { LiquidationLog, LiveSource } from '@plumb/feeds';
import { Access } from './access.ts';
import { AlertRunner } from './alerts/runner.ts';
import { createApp } from './app.ts';
import { createAuth } from './auth.ts';
import { openDatabase } from './db/index.ts';
import { readEnv } from './env.ts';
import { logger } from './lib/log.ts';
import { createMailer } from './lib/mail.ts';
import { post } from './lib/outbound.ts';
import { createPusher } from './lib/push.ts';
import { loadSecrets } from './lib/secrets.ts';
import { DEFAULT_FEEDS, loadNews, parseFeeds } from './market/news.ts';
import { LiquidationRecorder } from './market/recorder.ts';

const env = (() => {
  try {
    return readEnv(process.env);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
})();

const database = await openDatabase({ url: env.DATABASE_URL, dir: join(env.DATA_DIR, 'db') });
const { db } = database;
const secrets = await loadSecrets(db, env);
const mailer = await createMailer(env);
const access = new Access(db, env);
const auth = createAuth({ db, env, secret: secrets.auth, mailer });

const log = new LiquidationLog();
const feeds = env.NEWS_FEEDS ? parseFeeds(env.NEWS_FEEDS) : DEFAULT_FEEDS;
const source = new LiveSource({ log, news: () => loadNews(feeds), server: true });
// These take seconds to gather, so the first visitor should find them ready.
for (const gather of ['universe', 'derivatives', 'global', 'technicals'] as const)
  source.api[gather]().catch((e) => logger.warn(`Could not prepare ${gather}`, { error: String(e) }));
const pusher = createPusher({
  db,
  keys: secrets.push,
  contact: env.PUBLIC_URL.startsWith('https:') ? env.PUBLIC_URL : 'mailto:nobody@example.com',
  post,
});
const runner = new AlertRunner({
  db,
  source,
  accessOf: (id) => access.ofId(id),
  pusher,
  post,
  privateWebhooks: env.PRIVATE_WEBHOOKS,
});
const recorder = new LiquidationRecorder({ db, source, log });

// However many copies of the server share the database, one of them watches alerts and records liquidations.
const stopLeading = database.whileLeader(() => {
  logger.info('Watching alerts and recording liquidations');
  recorder.start();
  runner.start();
  return async () => {
    runner.stop();
    await recorder.stop();
  };
});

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
  billing: null,
  startedAt: Date.now(),
});
const server = serve({ fetch: app.fetch, port: env.PORT, hostname: env.HOST }, () =>
  logger.info(`Plumb server on port ${env.PORT}`, {
    app: env.PUBLIC_URL,
    database: env.DATABASE_URL ? 'PostgreSQL' : env.DATA_DIR,
  }),
);

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  // If something hangs, the process still ends.
  setTimeout(() => process.exit(1), 10_000).unref();
  await new Promise<void>((done) => {
    server.close(() => done());
    if ('closeIdleConnections' in server) server.closeIdleConnections();
  });
  await stopLeading();
  source.close();
  await database.close();
  process.exit(0);
}
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());
process.on('unhandledRejection', (e) => logger.error('Unhandled failure', { error: String(e) }));
