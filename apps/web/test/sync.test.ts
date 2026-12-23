// @vitest-environment jsdom
import { type Doc, type DocKind, docKey, type SyncRequest, type SyncResponse } from '@plumb/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = Partial<SyncResponse> | { status: number; code: string } | 'offline';

/** The modules keep state between calls, so every test loads its own. */
async function app() {
  vi.resetModules();
  localStorage.clear();
  const [sync, library, session, toasts] = await Promise.all([
    import('../src/lib/sync.ts'),
    import('../src/lib/library.ts'),
    import('../src/lib/session.ts'),
    import('../src/lib/toast.ts'),
  ]);
  const sent: SyncRequest[] = [];
  const paths: string[] = [];
  const answers: Answer[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    paths.push(url);
    if (!url.endsWith('/sync')) return Response.json({ user: null }, { status: 200 });
    const request = JSON.parse(String(init?.body)) as SyncRequest;
    sent.push(request);
    const answer = answers.shift() ?? {};
    if (answer === 'offline') throw new TypeError('Failed to fetch');
    if ('status' in answer && 'code' in answer)
      return Response.json({ error: { code: answer.code, message: 'No' } }, { status: answer.status });
    const cursor = request.cursor + 1;
    // Unless told otherwise, the server takes everything.
    const saved = request.changes.map((c) => ({ kind: c.kind, id: c.id, version: cursor }));
    return Response.json({ cursor, documents: [], saved, refused: [], more: false, ...answer });
  });
  const signIn = (id: string) => {
    session.useSession.setState({ user: { id, name: 'Ada', email: 'ada@example.com', role: 'user' } });
    sync.adopt(id);
  };
  const list = (id: string, bases: string[]) => library.putDoc('watchlist', id, { name: id, bases });
  const said = () => toasts.useToasts.getState().items.map((t) => t.title);
  return { ...sync, ...library, ...session, sent, paths, answers, signIn, list, said };
}

const ids = (r: SyncRequest | undefined) => r?.changes.map((c) => c.id).sort();
const from = (kind: DocKind, id: string, version: number, data: unknown): Doc =>
  ({ kind, id, data, version, createdAt: 1, updatedAt: Date.now() + 1_000, dirty: false }) as Doc;

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('syncing', () => {
  it('sends what changed once, and takes what other devices changed', async () => {
    const a = await app();
    a.list('mine', ['BTC']);
    a.signIn('ada');
    a.answers.push({
      saved: [{ kind: 'watchlist', id: 'mine', version: 1 }],
      documents: [from('watchlist', 'theirs', 1, { name: 'theirs', bases: ['ETH'] })],
    } as Partial<SyncResponse>);
    await a.syncNow();
    expect(ids(a.sent[0])).toEqual(['mine']);
    expect(a.getDoc('watchlist', 'theirs')?.data.bases).toEqual(['ETH']);
    expect(a.useSync.getState().status).toBe('done');
    await a.syncNow();
    expect(a.sent.at(-1)).toMatchObject({ cursor: 1, changes: [] });
  });

  it('keeps what the server refuses, says so once, and tries it again only after an edit', async () => {
    const a = await app();
    a.signIn('ada');
    a.list('one', []);
    a.list('two', []);
    const refused = [{ kind: 'watchlist', id: 'two', reason: 'limit' }];
    const saved = [{ kind: 'watchlist', id: 'one', version: 1 }];
    a.answers.push({ saved, refused } as Partial<SyncResponse>);
    await a.syncNow();
    expect(a.said()).toEqual(['1 watchlist stays on this device only']);
    expect(a.getDoc('watchlist', 'two')).toBeDefined();
    await a.syncNow();
    expect(ids(a.sent.at(-1))).toEqual([]);

    a.useLibrary.setState((s) => {
      const two = s.docs.watchlist.two!;
      return {
        docs: {
          ...s.docs,
          watchlist: { ...s.docs.watchlist, two: { ...two, updatedAt: two.updatedAt + 1 } },
        },
      };
    });
    a.answers.push({ saved: [], refused } as Partial<SyncResponse>);
    await a.syncNow();
    expect(ids(a.sent.at(-1))).toEqual(['two']);
    expect(a.said()).toHaveLength(1);
  });

  it('offers a refused item again when another one made room', async () => {
    const a = await app();
    a.signIn('ada');
    a.list('one', []);
    await a.syncNow();
    a.list('two', []);
    a.answers.push({ saved: [], refused: [{ kind: 'watchlist', id: 'two', reason: 'limit' }] });
    await a.syncNow();
    a.removeDoc('watchlist', 'one');
    await a.syncNow();
    // First the removal, then in the same go what now fits.
    expect(a.sent.slice(-2).map(ids)).toEqual([['one'], ['two']]);
    expect(a.pendingDocs()).toEqual([]);
  });

  it('leaves another person’s things behind, and takes along what was never in an account', async () => {
    const a = await app();
    a.signIn('ada');
    a.list('adas', []);
    await a.syncNow();
    a.list('offline', []);
    a.signIn('bob');
    expect(a.everyDoc().map((d) => d.id)).toEqual(['offline']);
    expect(a.said()).toEqual(['Another account was used on this device']);
    await a.syncNow();
    expect(a.sent.at(-1)).toMatchObject({ cursor: 0, changes: [{ id: 'offline' }] });
  });

  it('sends everything again when the server has lost its memory', async () => {
    const a = await app();
    a.signIn('ada');
    a.list('one', []);
    await a.syncNow();
    a.answers.push({ status: 409, code: 'start-over' });
    await a.syncNow();
    expect(a.sent.at(-1)).toMatchObject({ cursor: 0, changes: [{ id: 'one' }] });
    expect(a.useSync.getState().status).toBe('done');
  });

  it('waits a little longer after every failure', async () => {
    vi.useFakeTimers();
    const a = await app();
    a.signIn('ada');
    a.answers.push('offline', { status: 500, code: 'http' });
    await a.syncNow();
    expect(a.useSync.getState().status).toBe('offline');
    await vi.advanceTimersByTimeAsync(5_100);
    expect(a.sent).toHaveLength(2);
    expect(a.useSync.getState().status).toBe('failed');
    await vi.advanceTimersByTimeAsync(5_100);
    expect(a.sent).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(a.sent).toHaveLength(3);
    expect(a.useSync.getState().status).toBe('done');
  });

  it('asks who is signed in when the server no longer knows the session', async () => {
    const a = await app();
    a.signIn('ada');
    a.answers.push({ status: 401, code: 'signed-out' });
    await a.syncNow();
    await vi.waitFor(() => expect(a.useSession.getState().user).toBeNull());
    expect(a.paths.at(-1)).toBe('/api/me');
  });

  it('looks once more when it is asked to during a sync', async () => {
    const a = await app();
    a.signIn('ada');
    await Promise.all([a.syncNow(), a.syncNow(), a.syncNow()]);
    expect(a.sent.map((r) => r.cursor)).toEqual([0, 1]);
  });

  it('sends an edit made during a sync right after it', async () => {
    const a = await app();
    a.signIn('ada');
    a.list('one', ['BTC']);
    const first = a.syncNow();
    a.useLibrary.setState((s) => {
      const one = s.docs.watchlist.one!;
      const edited = { ...one, data: { name: 'one', bases: ['BTC', 'ETH'] }, updatedAt: one.updatedAt + 5 };
      return { docs: { ...s.docs, watchlist: { one: edited } } };
    });
    await first;
    expect(a.sent).toHaveLength(2);
    expect(a.sent[1]!.changes[0]!.data).toEqual({ name: 'one', bases: ['BTC', 'ETH'] });
    expect(a.everyDoc().find((d) => docKey(d) === docKey({ kind: 'watchlist', id: 'one' }))?.dirty).toBe(
      false,
    );
  });
});
