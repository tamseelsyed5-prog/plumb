import type { DocData, DocKind } from './documents.ts';

/**
 * One request carries changes both ways. A document's version is the number of the sync that last wrote it, so
 * the highest version a device has seen is also its place in the history.
 */
export interface SyncRequest {
  cursor: number;
  changes: DocChange[];
}
export interface DocChange {
  kind: DocKind;
  id: string;
  /** Version this change was made on. 0 for a new document. */
  base: number;
  /** `null` removes the document. */
  data: DocData[DocKind] | null;
  createdAt: number;
  updatedAt: number;
}
export interface SyncResponse {
  cursor: number;
  /** Written since the cursor, including what stood in the way of a change that was not saved. */
  documents: StoredDoc[];
  saved: { kind: DocKind; id: string; version: number }[];
  refused: { kind: DocKind; id: string; reason: RefusalReason }[];
  /** Ask again with the new cursor. */
  more: boolean;
}
export interface StoredDoc {
  kind: DocKind;
  id: string;
  version: number;
  data: DocData[DocKind] | null;
  createdAt: number;
  updatedAt: number;
}
/** `limit`: the plan is full. `full`: the account holds more than any account may. */
export type RefusalReason = 'limit' | 'full' | 'invalid';

/** Changes in one request. The rest follow in the next. */
export const MAX_CHANGES = 100;

const byId = <T extends { id: string }>(items: readonly T[]) => new Map(items.map((i) => [i.id, i]));

/**
 * Two devices changed the same document. The later edit wins, except in a portfolio: losing a transaction is
 * worse than seeing one twice, so transactions from both sides are kept.
 */
export function mergeDocuments<K extends DocKind>(
  kind: K,
  a: { data: DocData[K]; updatedAt: number },
  b: { data: DocData[K]; updatedAt: number },
): DocData[K] {
  const [older, newer] = a.updatedAt <= b.updatedAt ? [a, b] : [b, a];
  if (kind !== 'portfolio') return newer.data;
  const from = older.data as DocData['portfolio'];
  const to = newer.data as DocData['portfolio'];
  const transactions = [...byId([...from.transactions, ...to.transactions]).values()];
  return { ...to, transactions: transactions.sort((x, y) => x.time - y.time) } as DocData[K];
}

// ── On a device ────────────────────────────────────────────────────────

/** A document with what syncing needs to know about it. */
export interface Doc<K extends DocKind = DocKind> {
  kind: K;
  id: string;
  data: DocData[K];
  createdAt: number;
  updatedAt: number;
  /** Version the server last confirmed. 0 means it has never been sent. */
  version: number;
  /** Changed here since then. */
  dirty: boolean;
  /** Kept until the server has been told. */
  deleted?: boolean;
}

export const docKey = (d: { kind: DocKind; id: string }): string => `${d.kind}:${d.id}`;

/** Deep equality for plain data. A database does not keep the order of an object's keys. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const defined = (o: object) => Object.entries(o).filter(([, v]) => v !== undefined);
  const [x, y] = [defined(a), b as Record<string, unknown>];
  return x.length === defined(b).length && x.every(([k, v]) => same(v, y[k]));
}

/**
 * What a document should become when the server's version of it arrives. `undefined` means it should go.
 * The later edit wins, removals included, except that a portfolio never loses a transaction to a removal.
 */
export function reconcile(mine: Doc | undefined, theirs: StoredDoc): Doc | undefined {
  const { data, ...rest } = theirs;
  const server: Doc | undefined = data === null ? undefined : { ...rest, data, dirty: false };
  if (!mine) return server;
  // An answer that was overtaken by a newer one.
  if (theirs.version <= mine.version) return mine;
  if (!mine.dirty) return server;
  const again: Doc = { ...mine, version: theirs.version };
  const later = mine.updatedAt > theirs.updatedAt;
  const portfolio = mine.kind === 'portfolio';
  if (!server) return !mine.deleted && (portfolio || later) ? again : undefined;
  if (mine.deleted) return later && !portfolio ? again : server;
  const merged = mergeDocuments(mine.kind, mine, server);
  if (same(merged, server.data)) return server;
  return { ...again, data: merged, updatedAt: Math.max(mine.updatedAt, server.updatedAt) };
}

/** A device's documents after an answer has been applied to them. `sent` is what the request carried. */
export function applyAnswer(
  docs: Iterable<Doc>,
  sent: readonly Doc[],
  answer: Pick<SyncResponse, 'saved' | 'documents'>,
  now: number,
): Doc[] {
  const all = new Map(Array.from(docs, (d) => [docKey(d), d]));
  const before = new Map(sent.map((d) => [docKey(d), d]));
  for (const { version, ...ref } of answer.saved) {
    const key = docKey(ref);
    const was = before.get(key);
    const mine = all.get(key);
    if (!was) continue;
    // Made and removed again while the request was on its way. The server still has to hear about the removal.
    if (!mine) all.set(key, { ...was, version, deleted: true, dirty: true, updatedAt: now });
    else if (mine.updatedAt !== was.updatedAt) all.set(key, { ...mine, version });
    else if (mine.deleted) all.delete(key);
    else all.set(key, { ...mine, version, dirty: false });
  }
  for (const theirs of answer.documents) {
    const next = reconcile(all.get(docKey(theirs)), theirs);
    if (next) all.set(docKey(theirs), next);
    else all.delete(docKey(theirs));
  }
  return [...all.values()];
}

/** Stays below what the server accepts in one request. */
const MAX_BATCH_BYTES = 4_000_000;
/** As many changes as fit in one request. */
export function nextBatch(docs: readonly Doc[]): Doc[] {
  const batch: Doc[] = [];
  let bytes = 0;
  for (const d of docs) {
    bytes += JSON.stringify(d.data).length;
    if (batch.length === MAX_CHANGES || (batch.length > 0 && bytes > MAX_BATCH_BYTES)) break;
    batch.push(d);
  }
  return batch;
}

export const changeOf = (d: Doc): DocChange => ({
  kind: d.kind,
  id: d.id,
  base: d.version,
  data: d.deleted ? null : d.data,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
});
