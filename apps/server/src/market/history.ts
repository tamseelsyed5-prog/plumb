import { type LiquidationBucket, timeframeMs } from '@plumb/core';
import { FeedError, type HistoryInterval, LiquidationLog, type Sourced } from '@plumb/feeds';
import { and, eq, gte, inArray, max, min, sql } from 'drizzle-orm';
import { type Db, tables } from '../db/index.ts';

const { liquidationBucket } = tables;

const { BUCKET, LISTENING } = LiquidationLog;
/** When the last bucket in which someone listened is older than this, nobody does now. */
const STALLED = 3 * BUCKET;

/**
 * Recorded liquidations, read from the database so that every process gives the same answer. Refuses when the
 * record is empty or has stopped, because zeros would read as a calm market. Browsers then use their own count.
 */
export async function liquidationHistory(
  db: Db,
  q: { base: string | null; interval: HistoryInterval; limit: number },
  now = Date.now(),
): Promise<Sourced<LiquidationBucket[]>> {
  const ms = timeframeMs(q.interval);
  const from = Math.floor(now / ms) * ms - (q.limit - 1) * ms;
  const [[span], rows] = await Promise.all([
    db
      .select({ since: min(liquidationBucket.time), last: max(liquidationBucket.time) })
      .from(liquidationBucket)
      .where(eq(liquidationBucket.base, LISTENING)),
    db
      .select({
        time: liquidationBucket.time,
        listening: sql<boolean>`bool_or(${liquidationBucket.base} = ${LISTENING})`,
        long: sql<number>`sum(${liquidationBucket.long})::float8`,
        short: sql<number>`sum(${liquidationBucket.short})::float8`,
      })
      .from(liquidationBucket)
      .where(
        and(
          gte(liquidationBucket.time, from),
          q.base === null ? undefined : inArray(liquidationBucket.base, [q.base, LISTENING]),
        ),
      )
      .groupBy(liquidationBucket.time)
      .orderBy(liquidationBucket.time),
  ]);
  const since = span?.since;
  if (since == null || now - (span?.last ?? 0) > STALLED)
    throw new FeedError('network', 'No liquidations are being recorded here');
  const log = new LiquidationLog();
  for (const { listening, ...b } of rows) {
    if (listening) log.listen(b.time);
    log.merge('all', b);
  }
  return {
    data: log.history('all', q.interval, q.limit, now),
    via: 'Recorded by this server',
    asOf: now,
    since,
  };
}
