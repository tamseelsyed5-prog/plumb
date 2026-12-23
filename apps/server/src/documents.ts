import { type AccessSnapshot, type LimitKey, withinLimit } from '@plumb/access';
import {
  type AlertRule,
  type DocChange,
  type DocData,
  type DocKind,
  isDocId,
  isDocKind,
  isDocument,
  type SyncRequest,
  type SyncResponse,
} from '@plumb/core';
import { and, asc, eq, gt, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { type Db, type Query, tables } from './db/index.ts';

const { userDocument, userSync } = tables;

/** Beyond any honest use, whatever the plan. They keep one account from filling the disk. */
const MAX_DOCUMENTS = 10_000;
const MAX_BYTES = 512 * 1024;
const PAGE = 500;

const LIMITED: Partial<Record<DocKind, LimitKey>> = {
  watchlist: 'watchlists',
  portfolio: 'portfolios',
  screen: 'screens',
  alert: 'alerts',
};
/** Whether a document takes up a place in the plan. An alert that is switched off does not. */
const counts = (kind: DocKind, data: DocData[DocKind] | null): boolean =>
  data !== null && (kind !== 'alert' || (data as AlertRule).enabled);

const key = (d: { kind: string; id: string }) => `${d.kind}:${d.id}`;

/** Starts a write for this account. Holds the account's row, so writes happen one after another. */
export async function nextVersion(tx: Query, userId: string): Promise<number> {
  const [row] = await tx
    .insert(userSync)
    .values({ userId, version: 1 })
    .onConflictDoUpdate({ target: userSync.userId, set: { version: sql`${userSync.version} + 1` } })
    .returning({ version: userSync.version });
  return row!.version;
}

function isValid(c: DocChange): boolean {
  if (!isDocKind(c.kind) || !isDocId(c.id)) return false;
  if (c.data === null) return true;
  return isDocument(c.kind, c.data) && JSON.stringify(c.data).length <= MAX_BYTES;
}

/** Saves what a device changed, then answers with everything it has not seen. */
export async function syncDocuments(
  db: Db,
  userId: string,
  access: AccessSnapshot,
  { cursor, changes }: SyncRequest,
): Promise<SyncResponse | 'start-over'> {
  const [counter] = await db.select().from(userSync).where(eq(userSync.userId, userId));
  // Only after the database was restored from a backup.
  if (cursor > (counter?.version ?? 0)) return 'start-over';

  const saved: SyncResponse['saved'] = [];
  const refused: SyncResponse['refused'] = [];
  /** Stood in the way of a change. Sent back even when the device should have seen them. */
  const conflicts: { kind: DocKind; id: string }[] = [];
  let written: number | null = null;

  if (changes.length) {
    await db.transaction(async (tx) => {
      const version = await nextVersion(tx, userId);
      written = version;
      const rows = await tx
        .select({
          kind: userDocument.kind,
          id: userDocument.id,
          version: userDocument.version,
          exists: sql<boolean>`${userDocument.data} is not null`,
          enabled: sql<boolean>`coalesce(${userDocument.data} ->> 'enabled', 'true') = 'true'`,
        })
        .from(userDocument)
        .where(eq(userDocument.userId, userId));
      const known = new Map(rows.map((r) => [key(r), r]));
      const placed = new Map<DocKind, number>();
      for (const r of rows)
        if (r.exists && (r.kind !== 'alert' || r.enabled)) placed.set(r.kind, (placed.get(r.kind) ?? 0) + 1);
      let total = rows.length;

      const upserts = new Map<string, typeof userDocument.$inferInsert>();
      for (const c of changes) {
        const ref = { kind: c.kind, id: c.id };
        if (!isValid(c)) {
          refused.push({ ...ref, reason: 'invalid' });
          continue;
        }
        const current = known.get(key(c));
        // Making something anew where it was once removed is not a conflict.
        const fresh = !current || (!current.exists && c.base === 0);
        if (!fresh && current.version !== c.base) {
          conflicts.push(ref);
          continue;
        }
        const limit = LIMITED[c.kind];
        const had = !!current?.exists && (c.kind !== 'alert' || current.enabled);
        const has = counts(c.kind, c.data);
        const used = placed.get(c.kind) ?? 0;
        if (limit && has && !had && !withinLimit(access, limit, used)) {
          refused.push({ ...ref, reason: 'limit' });
          continue;
        }
        if (!current && !upserts.has(key(c)) && ++total > MAX_DOCUMENTS) {
          refused.push({ ...ref, reason: 'full' });
          continue;
        }
        placed.set(c.kind, used + Number(has) - Number(had));
        upserts.set(key(c), {
          userId,
          kind: c.kind,
          id: c.id,
          data: c.data,
          version,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
        });
        saved.push({ ...ref, version });
      }
      if (upserts.size)
        await tx
          .insert(userDocument)
          .values([...upserts.values()])
          .onConflictDoUpdate({
            target: [userDocument.userId, userDocument.kind, userDocument.id],
            set: {
              data: sql`excluded.data`,
              version: sql`excluded.version`,
              updatedAt: sql`excluded.updated_at`,
              writtenAt: sql`now()`,
            },
          });
    });
  }

  const columns = {
    kind: userDocument.kind,
    id: userDocument.id,
    version: userDocument.version,
    data: userDocument.data,
    createdAt: userDocument.createdAt,
    updatedAt: userDocument.updatedAt,
  };
  const mine = eq(userDocument.userId, userId);
  const rows = await db
    .select(columns)
    .from(userDocument)
    .where(
      and(
        mine,
        gt(userDocument.version, cursor),
        // The device knows what it just sent, and a new device has no use for what was removed.
        written === null ? undefined : ne(userDocument.version, written),
        cursor === 0 ? isNotNull(userDocument.data) : undefined,
      ),
    )
    .orderBy(asc(userDocument.version))
    .limit(PAGE + 1);

  let documents = rows;
  const more = rows.length > PAGE;
  if (more) {
    // One sync writes many documents under one version. Never stop in the middle of them.
    const cut = rows[PAGE]!.version;
    documents = rows.filter((r) => r.version < cut);
  }
  const last = documents.at(-1)?.version ?? cursor;
  const missing = conflicts.filter((c) => !documents.some((d) => key(d) === key(c)));
  if (missing.length) {
    const stood = await db
      .select(columns)
      .from(userDocument)
      .where(
        and(
          mine,
          inArray(
            userDocument.id,
            missing.map((c) => c.id),
          ),
        ),
      );
    documents = [...documents, ...stood.filter((d) => missing.some((c) => key(d) === key(c)))];
  }
  return { cursor: more ? last : Math.max(last, written ?? 0), documents, saved, refused, more };
}

/** Switches an alert off after it fired, unless it was edited in the meantime. Devices hear about it when they sync. */
export async function disableAlert(tx: Query, userId: string, rule: AlertRule, now: number): Promise<void> {
  const here = and(
    eq(userDocument.userId, userId),
    eq(userDocument.kind, 'alert'),
    eq(userDocument.id, rule.id),
  );
  const version = await nextVersion(tx, userId);
  await tx
    .update(userDocument)
    .set({
      data: { ...rule, enabled: false, updatedAt: now },
      version,
      updatedAt: now,
      writtenAt: sql`now()`,
    })
    .where(and(here, sql`${userDocument.data} ->> 'updatedAt' = ${String(rule.updatedAt)}`));
}
