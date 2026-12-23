import type { Doc, DocData, DocKind } from '@plumb/core';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { followTabs, jsonStorage } from './storage.ts';

export type Docs = { [K in DocKind]: Record<string, Doc<K>> };
interface LibraryState {
  docs: Docs;
  /** The account's version at the last sync: how far this device has read. */
  cursor: number;
  /** Account the synced documents belong to. */
  owner: string | null;
}

const empty = (): Docs => ({
  watchlist: {},
  portfolio: {},
  alert: {},
  screen: {},
  paper: {},
  layout: {},
  drawing: {},
});

export const useLibrary = create<LibraryState>()(
  persist((): LibraryState => ({ docs: empty(), cursor: 0, owner: null }), {
    name: 'plumb.library',
    version: 1,
    storage: jsonStorage(),
    merge: (saved, current) => {
      const s = saved as Partial<LibraryState> | undefined;
      return { ...current, ...s, docs: { ...empty(), ...s?.docs } };
    },
  }),
);

followTabs(useLibrary);

export const newId = (): string => crypto.randomUUID().slice(0, 13);

function write<K extends DocKind>(
  kind: K,
  id: string,
  change: (d: Doc<K> | undefined) => Doc<K> | undefined,
): void {
  useLibrary.setState((s) => {
    const { [id]: old, ...rest } = s.docs[kind] as Record<string, Doc<K>>;
    const next = change(old);
    return { docs: { ...s.docs, [kind]: next ? { ...rest, [id]: next } : rest } };
  });
}

export function putDoc<K extends DocKind>(kind: K, id: string, data: DocData[K]): void {
  const now = Date.now();
  write(kind, id, (d) => ({
    kind,
    id,
    data,
    createdAt: d?.createdAt ?? now,
    updatedAt: now,
    version: d?.version ?? 0,
    dirty: true,
  }));
}

export function removeDoc(kind: DocKind, id: string): void {
  write(kind, id, (d) =>
    // Never synced: nothing to tell the server.
    !d || d.version === 0 ? undefined : { ...d, deleted: true, dirty: true, updatedAt: Date.now() },
  );
}

/** Brings back a document that `removeDoc` took away, for undo. */
export const restoreDoc = <K extends DocKind>(doc: Doc<K>): void =>
  write(doc.kind, doc.id, (d) => ({
    ...doc,
    version: d?.version ?? doc.version,
    dirty: true,
    updatedAt: Date.now(),
  }));

/** Puts a document in place exactly as given. */
export const setDoc = <K extends DocKind>(doc: Doc<K>): void => write(doc.kind, doc.id, () => doc);

/** Everything stored, including removed documents the server has not been told about. */
export const everyDoc = (docs: Docs = useLibrary.getState().docs): Doc[] =>
  Object.values(docs).flatMap((byId) => Object.values(byId) as Doc[]);
export function docsFrom(list: Iterable<Doc>): Docs {
  const docs = empty();
  for (const d of list) (docs[d.kind] as Record<string, Doc>)[d.id] = d;
  return docs;
}

/** Leaves nothing behind on this device. */
export function clearLibrary(): void {
  useLibrary.setState({ docs: empty(), cursor: 0, owner: null });
}

/** Keeps the documents, but as if they had never been in an account. */
export function disownLibrary(): void {
  const docs = everyDoc()
    .filter((d) => !d.deleted)
    .map((d) => ({ ...d, version: 0, dirty: true }));
  useLibrary.setState({ docs: docsFrom(docs), cursor: 0, owner: null });
}

const lists = new WeakMap<object, unknown[]>();
/** Oldest first. The same array until a document of this kind changes. */
export function listDocs<K extends DocKind>(kind: K): Doc<K>[] {
  const record = useLibrary.getState().docs[kind];
  let list = lists.get(record) as Doc<K>[] | undefined;
  if (!list) {
    list = Object.values(record as Record<string, Doc<K>>)
      .filter((d) => !d.deleted)
      .sort((a, b) => a.createdAt - b.createdAt);
    lists.set(record, list);
  }
  return list;
}
export const useDocs = <K extends DocKind>(kind: K): Doc<K>[] => useLibrary(() => listDocs(kind));
export const getDoc = <K extends DocKind>(kind: K, id: string): Doc<K> | undefined => {
  const d = useLibrary.getState().docs[kind][id] as Doc<K> | undefined;
  return d?.deleted ? undefined : d;
};
export const useDoc = <K extends DocKind>(kind: K, id: string): Doc<K> | undefined =>
  useLibrary(() => getDoc(kind, id));

// ── Watchlists ─────────────────────────────────────────────────────────

/** The star on every asset writes here. Created on first use. */
export const FAVORITES = 'favorites';

export const isStarred = (base: string): boolean =>
  getDoc('watchlist', FAVORITES)?.data.bases.includes(base) ?? false;

export function toggleInList(id: string, base: string): boolean {
  const d = getDoc('watchlist', id);
  const bases = d?.data.bases ?? [];
  const added = !bases.includes(base);
  putDoc('watchlist', id, {
    name: d?.data.name ?? 'Watchlist',
    bases: added ? [...bases, base] : bases.filter((b) => b !== base),
  });
  return added;
}
