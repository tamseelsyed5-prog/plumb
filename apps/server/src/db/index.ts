import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { logger } from '../lib/log.ts';
import * as schema from './schema.ts';

export * as tables from './schema.ts';
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
/** A database or a transaction. */
export type Query = Pick<Db, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

type Stop = () => void | Promise<void>;
export interface Database {
  db: Db;
  /**
   * Runs `job` in one process at a time, however many share the database. Another takes over when it stops.
   * Returns a function that stops this process's part.
   */
  whileLeader(job: () => Stop): Stop;
  close(): Promise<void>;
}

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));
/** Any two numbers that nothing else in the database uses as advisory locks. */
const MIGRATION_LOCK = 7_586_231;
const LEADER_LOCK = 7_586_232;
const RETRY_LEADER_MS = 15_000;

/** PostgreSQL when an address is given. Otherwise the same engine embedded in this process, stored in `dir`. */
export async function openDatabase({ url, dir }: { url?: string; dir?: string }): Promise<Database> {
  return url ? openPostgres(url) : openEmbedded(dir);
}

async function openEmbedded(dir?: string): Promise<Database> {
  const [{ PGlite }, { drizzle }, { migrate }] = await Promise.all([
    import('@electric-sql/pglite'),
    import('drizzle-orm/pglite'),
    import('drizzle-orm/pglite/migrator'),
  ]);
  if (dir) mkdirSync(dir, { recursive: true });
  const client = await PGlite.create(dir ? { dataDir: dir } : {});
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  return { db, whileLeader: (job) => job(), close: () => client.close() };
}

async function openPostgres(url: string): Promise<Database> {
  const [{ default: pg }, { drizzle }, { migrate }] = await Promise.all([
    import('pg'),
    import('drizzle-orm/node-postgres'),
    import('drizzle-orm/node-postgres/migrator'),
  ]);
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  // An idle connection can drop at any time. The pool replaces it.
  pool.on('error', (e) => logger.warn('Database connection dropped', { error: e.message }));
  const db = drizzle(pool, { schema });

  const c = await pool.connect();
  try {
    await c.query('select pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await migrate(db, { migrationsFolder });
  } finally {
    await c.query('select pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
    c.release();
  }

  const whileLeader = (job: () => Stop): Stop => {
    let stopped = false;
    let resign: Stop = () => {};
    let timer: ReturnType<typeof setTimeout>;
    const run = async () => {
      // The lock belongs to a connection of its own, so it is released even if this process dies.
      const client = new pg.Client({ connectionString: url, keepAlive: true });
      let end: Stop | null = null;
      const over = () => {
        const stop = end;
        end = null;
        void stop?.();
        client.removeAllListeners();
        client.on('error', () => {});
        client.end().catch(() => {});
        if (!stopped) timer = setTimeout(run, RETRY_LEADER_MS);
      };
      try {
        client.on('error', over);
        await client.connect();
        const { rows } = await client.query('select pg_try_advisory_lock($1) as mine', [LEADER_LOCK]);
        if (!rows[0].mine || stopped) return over();
        client.on('end', over);
        end = job();
        resign = async () => {
          const stop = end;
          end = null;
          client.removeAllListeners();
          client.on('error', () => {});
          await stop?.();
          await client.end();
        };
      } catch (e) {
        logger.warn('Could not take part in choosing a leader', { error: String(e) });
        over();
      }
    };
    void run();
    return async () => {
      stopped = true;
      clearTimeout(timer);
      await resign();
    };
  };
  return { db, whileLeader, close: () => pool.end() };
}
