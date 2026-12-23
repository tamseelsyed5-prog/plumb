import {
  type AlertRule,
  applyAnswer,
  changeOf,
  type Doc,
  type DocKind,
  docKey,
  nextBatch,
  type RefusalReason,
  type SyncResponse,
} from '@plumb/core';
import { create } from 'zustand';
import { DEMO } from '../config.ts';
import { countWords } from './backup.ts';
import { docsFrom, everyDoc, useLibrary } from './library.ts';
import { ServerError, server } from './server.ts';
import { refreshSession, useSession } from './session.ts';
import { toast } from './toast.ts';

/**
 * Keeps the library in step with the account. The device always holds everything, so the app works the same
 * without a connection. The server numbers every sync. A document changed in two places comes back with the
 * number it has there, is merged here, and is sent again.
 */

interface Held {
  kind: DocKind;
  reason: RefusalReason;
  /** The edit that was refused. A later one is tried again. */
  updatedAt: number;
}
type HeldDocs = Readonly<Record<string, Held>>;

export const useSync = create<{
  status: 'off' | 'syncing' | 'done' | 'offline' | 'failed';
  /** When this device and the account last agreed. */
  at: number | null;
  /** Documents the server would not take. They stay on this device. */
  held: HeldDocs;
}>()(() => ({ status: 'off', at: null, held: {} }));

/** Changes the server has not seen, without the ones it has refused. */
export function pendingDocs(): Doc[] {
  const { held } = useSync.getState();
  return everyDoc().filter((d) => d.dirty && held[docKey(d)]?.updatedAt !== d.updatedAt);
}

const told = new Set<string>();
function hold(sent: readonly Doc[], { saved, refused }: SyncResponse): void {
  const before = new Map(sent.map((d) => [docKey(d), d]));
  let held = { ...useSync.getState().held };
  // Something made room, so what was refused for lack of it gets another chance.
  const freed = new Set(
    saved
      .map((s) => before.get(docKey(s))!)
      .filter((d) => d.deleted || (d.kind === 'alert' && !(d.data as AlertRule).enabled))
      .map((d) => d.kind),
  );
  held = Object.fromEntries(
    Object.entries(held).filter(([, h]) => h.reason !== 'limit' || !freed.has(h.kind)),
  );
  for (const { kind, id, reason } of refused) {
    const key = docKey({ kind, id });
    held[key] = { kind, reason, updatedAt: before.get(key)?.updatedAt ?? 0 };
  }
  useSync.setState({ held });

  const news = refused.filter((r) => !told.has(docKey(r)));
  if (!news.length) return;
  for (const r of news) told.add(docKey(r));
  const words = countWords(news.map((r) => r.kind)) ?? '';
  toast(`${words} ${news.length === 1 ? 'stays' : 'stay'} on this device only`, {
    detail: {
      limit: 'Your plan has no room for more in your account.',
      full: 'Your account cannot hold any more items.',
      invalid: 'The server could not read it. Update the app and try again.',
    }[news[0]!.reason],
  });
}

/** Two sides that never agree would otherwise ask each other forever. */
const MAX_ROUNDS = 200;

async function exchange(userId: string): Promise<void> {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const batch = nextBatch(pendingDocs());
    const { cursor } = useLibrary.getState();
    let answer: SyncResponse;
    try {
      answer = await server<SyncResponse>('POST', '/sync', { cursor, changes: batch.map(changeOf) });
    } catch (e) {
      if (!(e instanceof ServerError) || e.code !== 'start-over') throw e;
      // The server was restored from a backup and knows less than this device does.
      useLibrary.setState({
        docs: docsFrom(everyDoc().map((d) => ({ ...d, version: 0, dirty: true }))),
        cursor: 0,
      });
      continue;
    }
    const { owner, docs } = useLibrary.getState();
    if (owner !== userId || useSession.getState().user?.id !== userId) return;
    // One write for everything, because each write stores the whole library.
    useLibrary.setState({
      docs: docsFrom(applyAnswer(everyDoc(docs), batch, answer, Date.now())),
      cursor: answer.cursor,
    });
    hold(batch, answer);
    if (!answer.more && pendingDocs().length === 0) return;
  }
  throw new Error('This device and the account do not agree.');
}

/** Tabs share one library, so only one of them talks to the server at a time. */
async function takeTurn(userId: string): Promise<void> {
  if (!navigator.locks) return exchange(userId);
  const name = 'plumb-sync';
  const done = await navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
    if (lock) await exchange(userId);
    return lock !== null;
  });
  if (done) return;
  await navigator.locks.request(name, async () => {
    await useLibrary.persist.rehydrate();
    await exchange(userId);
  });
}

/** Makes the library belong to whoever signed in. What came from someone else's account is not taken along. */
export function adopt(userId: string): void {
  const { owner, docs } = useLibrary.getState();
  if (owner === userId) return;
  const all = everyDoc(docs);
  const mine = owner === null ? all : all.filter((d) => d.version === 0);
  useLibrary.setState({ owner: userId, cursor: 0, docs: docsFrom(mine) });
  if (mine.length < all.length)
    toast('Another account was used on this device', {
      detail: 'Its lists, portfolios and alerts were removed from here. That account still has them.',
      duration: 10_000,
    });
}

const RETRY_MS = [5_000, 20_000, 60_000];
/** How soon a change on another device shows up here while the app is on screen. */
const POLL_MS = 60_000;
/** Long enough to send a burst of edits as one. */
const SETTLE_MS = 1_200;

let running: Promise<void> | null = null;
let again = false;
let failures = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const later = (ms: number): void => {
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), ms);
};

/** Resolves when this device and the account agree, or could not. `useSync` says which. */
export function syncNow(): Promise<void> {
  const user = useSession.getState().user;
  if (!user) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  clearTimeout(timer);
  useSync.setState({ status: 'syncing' });
  running = takeTurn(user.id)
    .then(() => {
      failures = 0;
      useSync.setState({ status: 'done', at: Date.now() });
      if (!document.hidden) later(POLL_MS);
    })
    .catch((e: unknown) => {
      const status = e instanceof ServerError ? e.status : null;
      useSync.setState({ status: status === 0 ? 'offline' : 'failed' });
      if (status === null) console.error(e);
      // Signed out from another device, or the account is gone.
      if (status === 401) void refreshSession();
      else later(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]!);
    })
    .then(() => {
      running = null;
      if (!again) return;
      again = false;
      return syncNow();
    });
  return running;
}

const limitsOf = () => JSON.stringify(useSession.getState().access.limits);

export function startSync(): void {
  if (DEMO) return;
  let limits = limitsOf();
  // Who was signed in last time is known before the server has answered.
  const user = useSession.getState().user;
  if (user) {
    adopt(user.id);
    void syncNow();
  }
  useSession.subscribe((s, prev) => {
    if (s.user?.id !== prev.user?.id) {
      clearTimeout(timer);
      told.clear();
      useSync.setState({ status: 'off', held: {} });
      limits = limitsOf();
      if (!s.user) return;
      adopt(s.user.id);
      void syncNow();
    } else if (s.user && limitsOf() !== limits) {
      // Another plan may have room for what was refused.
      limits = limitsOf();
      useSync.setState({ held: {} });
      void syncNow();
    }
  });
  useLibrary.subscribe((s, prev) => {
    if (s.docs !== prev.docs && !running && useSession.getState().user && pendingDocs().length)
      later(SETTLE_MS);
  });
  document.addEventListener('visibilitychange', () => {
    // On the way out, do not wait for more edits. On the way back, other devices may have been busy.
    if (!document.hidden || pendingDocs().length) void syncNow();
  });
  window.addEventListener('online', () => void syncNow());
}
