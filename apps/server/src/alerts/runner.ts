import { randomUUID } from 'node:crypto';
import type { AccessSnapshot } from '@plumb/access';
import {
  type AlertFiring,
  type AlertMemory,
  type AlertRule,
  type AssetDerivatives,
  aggregateDerivatives,
  comesFrom,
  DAY,
  describeAlert,
  evaluateAlert,
  formatMetric,
  HOUR,
  isAboutFutures,
  LAST_HOUR,
  readLastHour,
} from '@plumb/core';
import type { DataSource } from '@plumb/feeds';
import { and, eq, gt, lt, max } from 'drizzle-orm';
import { type Db, tables } from '../db/index.ts';
import { disableAlert } from '../documents.ts';
import { logger } from '../lib/log.ts';
import type { Post } from '../lib/outbound.ts';
import type { Pusher } from '../lib/push.ts';
import { deliverWebhook, firingText } from './webhook.ts';

const { alertFiring, userDocument } = tables;

const REFRESH_MS = 5_000;
/** For figures that have to be asked for. The source keeps the slow ones for longer than this. */
const POLL_MS = 30_000;
const ACCESS_FOR_MS = 60_000;
/** A write can become visible a little after the time it carries. Reading a bit back catches those. */
const OVERLAP_MS = 30_000;
const PRUNE_MS = HOUR;
/** How long people can look back at what fired. */
const KEEP_MS = 90 * DAY;

interface Watched {
  userId: string;
  rule: AlertRule;
  version: number;
  memory: AlertMemory;
}

export interface RunnerOptions {
  db: Db;
  source: DataSource;
  accessOf(userId: string): Promise<AccessSnapshot>;
  pusher: Pick<Pusher, 'send'>;
  post: Post;
  privateWebhooks: boolean;
  now?: () => number;
}

/** Watches everyone's alerts against live prices, so they fire while nobody has the app open. */
export class AlertRunner {
  private readonly watched = new Map<string, Watched>();
  private readonly byBase = new Map<string, Set<Watched>>();
  private readonly access = new Map<string, { at: number; value: Promise<AccessSnapshot> }>();
  private readonly o: RunnerOptions;
  private readonly now: () => number;
  /** Latest write read so far, by the database's clock. */
  private seen = new Date(0);
  private stops: (() => void)[] = [];
  private refreshing: Promise<void> | null = null;
  fired = 0;

  constructor(o: RunnerOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
  }

  get size(): number {
    return this.watched.size;
  }

  start(): void {
    const { source } = this.o;
    const every = (ms: number, job: () => void) => {
      job();
      const t = setInterval(job, ms);
      return () => clearInterval(t);
    };
    const read = <T>(p: T | (() => T | null)): T | null =>
      typeof p === 'function' ? (p as () => T | null)() : p;
    this.stops = [
      every(REFRESH_MS, () => void this.refresh()),
      source.subscribe({ type: 'tickers' }, (p) => {
        for (const t of read(p) ?? []) this.check(t.base, (m) => (comesFrom(m, 'tickers') ? t[m] : null));
      }),
      source.subscribe({ type: 'derivatives' }, (p) =>
        this.onDerivatives(aggregateDerivatives(read(p) ?? [])),
      ),
      every(POLL_MS, () => void this.poll()),
      every(PRUNE_MS, () => void this.prune()),
    ];
  }

  stop(): void {
    for (const s of this.stops) s();
    this.stops = [];
    this.watched.clear();
    this.byBase.clear();
    this.seen = new Date(0);
  }

  private async prune(): Promise<void> {
    await this.o.db
      .delete(alertFiring)
      .where(lt(alertFiring.time, this.now() - KEEP_MS))
      .catch((e: unknown) => logger.warn('Old alert events could not be removed', { error: String(e) }));
  }

  /** Reads alerts written since the last look. Runs on its own, and at once when this process saved some. */
  refresh(): Promise<void> {
    this.refreshing ??= this.load()
      .catch((e: unknown) => logger.error('Alerts could not be read', { error: String(e) }))
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  private async load(): Promise<void> {
    const { db } = this.o;
    const first = this.seen.getTime() === 0;
    const rows = await db
      .select()
      .from(userDocument)
      .where(
        and(
          eq(userDocument.kind, 'alert'),
          gt(userDocument.writtenAt, new Date(this.seen.getTime() - OVERLAP_MS)),
        ),
      );
    // After a restart, the time an alert last fired comes from the record, or a repeating one would fire again at once.
    const last = first
      ? new Map(
          (
            await db
              .select({ userId: alertFiring.userId, id: alertFiring.alertId, time: max(alertFiring.time) })
              .from(alertFiring)
              .groupBy(alertFiring.userId, alertFiring.alertId)
          ).map((r) => [`${r.userId}:${r.id}`, r.time]),
        )
      : null;
    for (const r of rows) {
      if (r.writtenAt > this.seen) this.seen = r.writtenAt;
      const key = `${r.userId}:${r.id}`;
      const known = this.watched.get(key);
      if (known?.version === r.version) continue;
      if (known) this.drop(key);
      const rule = r.data as AlertRule | null;
      if (!rule?.enabled) continue;
      const w: Watched = {
        userId: r.userId,
        rule,
        version: r.version,
        memory: { lastValue: null, lastFiredAt: last?.get(key) ?? known?.memory.lastFiredAt ?? null },
      };
      // Switching an alert back on is a wish to hear from it again.
      if (rule.repeat === 'once') w.memory.lastFiredAt = null;
      this.watched.set(key, w);
      const set = this.byBase.get(rule.base) ?? new Set();
      this.byBase.set(rule.base, set.add(w));
    }
  }

  private drop(key: string): void {
    const w = this.watched.get(key);
    if (!w) return;
    this.watched.delete(key);
    const set = this.byBase.get(w.rule.base);
    set?.delete(w);
    if (!set?.size) this.byBase.delete(w.rule.base);
  }

  private check(
    base: string,
    read: (metric: AlertRule['metric']) => number | null | undefined,
    atLeast = false,
  ): void {
    for (const w of this.byBase.get(base) ?? []) {
      const value = read(w.rule.metric);
      if (value == null) continue;
      const before = w.memory.lastFiredAt;
      const { memory, firing } = evaluateAlert(w.rule, w.memory, value, this.now(), atLeast);
      w.memory = memory;
      if (firing)
        this.fire(w, firing, before).catch((e: unknown) => {
          // Most likely the account is gone.
          logger.warn('Alert could not be recorded', { error: String(e) });
          this.drop(`${w.userId}:${w.rule.id}`);
        });
    }
  }

  private onDerivatives(assets: AssetDerivatives[]): void {
    for (const a of assets) this.check(a.base, (m) => (comesFrom(m, 'derivatives') ? a[m] : null));
  }

  /** Reads the figures that do not arrive on their own, if anyone watches them. */
  async poll(): Promise<void> {
    await Promise.all([this.checkLiquidations(), this.checkTechnicals()]);
  }

  /** The assets with an alert on a figure from this source. */
  private watchedFor(source: 'liquidations' | 'technicals'): Set<string> {
    const rules = [...this.watched.values()].map((w) => w.rule);
    return new Set(rules.filter((r) => comesFrom(r.metric, source)).map((r) => r.base));
  }

  private async checkTechnicals(): Promise<void> {
    const bases = this.watchedFor('technicals');
    if (!bases.size) return;
    const { api } = this.o.source;
    const all = (await api.technicals().catch(() => null))?.data ?? {};
    for (const base of bases) {
      // One answer holds what is traded most. The rest is asked for one by one.
      const t = all[base] ?? (await api.assetTechnicals({ base }).catch(() => null))?.data;
      if (t) this.check(base, (m) => (comesFrom(m, 'technicals') ? t[m] : null));
    }
  }

  private async checkLiquidations(): Promise<void> {
    for (const base of this.watchedFor('liquidations')) {
      const r = await this.o.source.api.liquidationHistory({ base, ...LAST_HOUR }).catch(() => null);
      if (!r) continue;
      const { value, atLeast } = readLastHour(r.data);
      this.check(base, (m) => (comesFrom(m, 'liquidations') ? value : null), atLeast);
    }
  }

  private accessOf(userId: string): Promise<AccessSnapshot> {
    const hit = this.access.get(userId);
    if (hit && this.now() - hit.at < ACCESS_FOR_MS) return hit.value;
    const value = this.o.accessOf(userId);
    this.access.set(userId, { at: this.now(), value });
    value.catch(() => this.access.delete(userId));
    return value;
  }

  /** How many of this person's running alerts are older. */
  private rankOf(w: Watched): number {
    let rank = 0;
    for (const x of this.watched.values())
      if (x.userId === w.userId && x.rule.createdAt < w.rule.createdAt) rank++;
    return rank;
  }

  private async fire(w: Watched, firing: AlertFiring, before: number | null): Promise<void> {
    const { rule, userId } = w;
    // Counted before anything else happens: others that fire on the same price are about to free their places.
    const rank = this.rankOf(w);
    const access = await this.accessOf(userId);
    const max = access.limits.alerts;
    const included = !isAboutFutures(rule.metric) || access.features['alerts.derivatives'];
    // A plan that shrank keeps its oldest alerts running. The rest wait, as if they had not fired.
    if (!included || (max !== null && rank >= max)) {
      w.memory = { ...w.memory, lastFiredAt: before };
      return;
    }
    const id = randomUUID();
    const text = firingText(rule, firing.value);
    if (rule.repeat === 'once') this.drop(`${userId}:${rule.id}`);
    await this.o.db.transaction(async (tx) => {
      await tx.insert(alertFiring).values({
        id,
        userId,
        alertId: rule.id,
        base: rule.base,
        text,
        value: firing.value,
        time: firing.time,
      });
      if (rule.repeat === 'once') await disableAlert(tx, userId, rule, firing.time);
    });
    this.fired++;
    const reading = `Now ${formatMetric(rule.metric, firing.value)}`;
    await Promise.all([
      this.o.pusher.send(userId, {
        title: describeAlert(rule),
        body: rule.note ? `${reading}. ${rule.note}` : reading,
        url: `/chart/${rule.base}`,
        tag: rule.id,
      }),
      (async () => {
        if (!rule.webhookUrl || !access.features['alerts.webhook'] || !access.flags.webhooks) return;
        const webhook = await deliverWebhook(
          rule.webhookUrl,
          { rule, firing, text },
          { post: this.o.post, allowPrivate: this.o.privateWebhooks },
        );
        await this.o.db.update(alertFiring).set({ webhook }).where(eq(alertFiring.id, id));
      })(),
    ]);
  }
}
