import { DAY, HOUR } from '@plumb/core';
import type { DataSource, LiquidationLog } from '@plumb/feeds';
import { asc, gte, lt, sql } from 'drizzle-orm';
import { type Db, tables } from '../db/index.ts';
import { logger } from '../lib/log.ts';

const { liquidationBucket } = tables;
export const KEEP_MS = 31 * DAY;
const SAVE_MS = 15_000;

/** Writes liquidations down as they happen. This is the only way anyone gets a history of them. */
export class LiquidationRecorder {
  private readonly o: { db: Db; source: DataSource; log: LiquidationLog };
  private stops: (() => void)[] = [];

  constructor(o: { db: Db; source: DataSource; log: LiquidationLog }) {
    this.o = o;
  }

  start(): void {
    const { db, source, log } = this.o;
    let stopped = false;
    void (async () => {
      try {
        log.clear();
        const rows = await db
          .select()
          .from(liquidationBucket)
          .where(gte(liquidationBucket.time, Date.now() - KEEP_MS))
          .orderBy(asc(liquidationBucket.time));
        for (const { base, ...b } of rows) log.merge(base, b);
      } catch (e) {
        // Recording on top of totals that were not read would overwrite them with smaller ones.
        logger.error('Recorded liquidations could not be read, so none are recorded now', {
          error: String(e),
        });
        return;
      }
      if (stopped) return;
      this.stops.push(source.subscribe({ type: 'liquidations' }, () => {}));
      const save = setInterval(() => void this.save(), SAVE_MS);
      const prune = setInterval(() => void this.prune(), HOUR);
      this.stops.push(
        () => clearInterval(save),
        () => clearInterval(prune),
      );
    })();
    this.stops.push(() => {
      stopped = true;
    });
  }

  async stop(): Promise<void> {
    for (const s of this.stops) s();
    this.stops = [];
    await this.save();
  }

  async save(): Promise<void> {
    const rows = this.o.log.takeUnsaved().map(({ base, bucket }) => ({ base, ...bucket }));
    try {
      for (let i = 0; i < rows.length; i += 500)
        await this.o.db
          .insert(liquidationBucket)
          .values(rows.slice(i, i + 500))
          .onConflictDoUpdate({
            target: [liquidationBucket.base, liquidationBucket.time],
            set: { long: sql`excluded.long`, short: sql`excluded.short` },
          });
    } catch (e) {
      logger.error('Liquidations could not be saved', { error: String(e), rows: rows.length });
    }
  }

  private async prune(): Promise<void> {
    await this.o.db
      .delete(liquidationBucket)
      .where(lt(liquidationBucket.time, Date.now() - KEEP_MS))
      .catch((e: unknown) => logger.warn('Old liquidations were not removed', { error: String(e) }));
  }
}
