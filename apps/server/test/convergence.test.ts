import { applyAnswer, changeOf, type Doc, docKey, nextBatch, type SyncResponse } from '@plumb/core';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { tables } from '../src/db/index.ts';
import { createTestServer, type TestServer } from './support.ts';

let s: TestServer;
beforeAll(async () => {
  s = await createTestServer();
});
afterAll(() => s.close());

/** Repeatable, so a failure can be looked at. */
function dice(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return { below: (n: number) => Math.floor(next() * n), next };
}

type Person = Awaited<ReturnType<TestServer['person']>>;
/** A phone or a laptop: the app's own rules, without a screen. */
function device(who: Person) {
  let docs = new Map<string, Doc>();
  let cursor = 0;
  return {
    docs: () => docs,
    edit(kind: 'watchlist' | 'portfolio', id: string, time: number, tx: string) {
      const key = docKey({ kind, id });
      const old = docs.get(key);
      const was = old && !old.deleted ? (old.data as { transactions?: object[] }) : undefined;
      const transaction = { id: tx, base: 'BTC', type: 'buy', quantity: 1, price: 1, fee: 0, time, note: '' };
      const data =
        kind === 'watchlist'
          ? { name: tx, bases: ['BTC'] }
          : { name: 'P', transactions: [...(was?.transactions ?? []), transaction] };
      docs.set(key, {
        kind,
        id,
        data: data as never,
        createdAt: old?.createdAt ?? time,
        updatedAt: time,
        version: old?.version ?? 0,
        dirty: true,
      });
    },
    remove(kind: 'watchlist' | 'portfolio', id: string, time: number) {
      const key = docKey({ kind, id });
      const old = docs.get(key);
      if (!old) return;
      if (old.version === 0) docs.delete(key);
      else docs.set(key, { ...old, deleted: true, dirty: true, updatedAt: time });
    },
    async sync(during?: (sent: readonly Doc[]) => void) {
      for (let round = 0; round < 20; round++) {
        const batch = nextBatch([...docs.values()].filter((d) => d.dirty));
        const r = await who.post('/api/sync', { cursor, changes: batch.map(changeOf) });
        expect(r.status, JSON.stringify(r.data)).toBe(200);
        const answer = r.data as SyncResponse;
        expect(answer.refused).toEqual([]);
        during?.(batch);
        during = undefined;
        docs = new Map(applyAnswer(docs.values(), batch, answer, Date.now()).map((d) => [docKey(d), d]));
        cursor = answer.cursor;
        if (!answer.more && ![...docs.values()].some((d) => d.dirty)) return;
      }
      throw new Error('This device never settled');
    },
  };
}

it('brings three devices to the same place, whatever happens on them and in whatever order', async () => {
  for (let seed = 1; seed <= 8; seed++) {
    const { below, next } = dice(seed);
    const who = await s.person();
    const devices = [device(who), device(who), device(who)];
    // In the past, because the server does not believe in edits from the future.
    let time = Date.now() - 1_000_000;
    let n = 0;
    const act = (d: (typeof devices)[number], on?: Doc) => {
      const kind = (on?.kind as 'watchlist' | undefined) ?? (below(2) ? 'watchlist' : 'portfolio');
      const id = on?.id ?? `d${below(12)}`;
      time += 1_000;
      if (next() < 0.35) d.remove(kind, id, time);
      else d.edit(kind, id, time, `t${n++}`);
    };
    /** Nobody waits for a request to finish before they touch the same thing again. */
    const meanwhile = (d: (typeof devices)[number]) => (sent: readonly Doc[]) => {
      for (const doc of sent) if (next() < 0.5) act(d, doc);
    };
    for (let step = 0; step < 60; step++) {
      const d = devices[below(3)]!;
      if (next() < 0.7) act(d);
      else await d.sync(meanwhile(d));
    }
    // Once around to send everything, once more to hear about it.
    for (const d of [...devices, ...devices]) await d.sync();

    const seen = devices.map((d) =>
      [...d.docs().values()]
        .map(({ kind, id, data, version, dirty, deleted }) => ({ kind, id, data, version, dirty, deleted }))
        .sort((a, b) => docKey(a).localeCompare(docKey(b))),
    );
    expect(seen[1], `seed ${seed}`).toEqual(seen[0]);
    expect(seen[2], `seed ${seed}`).toEqual(seen[0]);
    expect(seen[0]!.every((d) => !d.dirty && !d.deleted)).toBe(true);
    const rows = await s.db.select().from(tables.userDocument).where(eq(tables.userDocument.userId, who.id));
    const kept = rows
      .filter((r) => r.data !== null)
      .map((r) => ({ key: docKey(r), data: r.data, version: r.version }));
    expect(kept.sort((a, b) => a.key.localeCompare(b.key))).toEqual(
      seen[0]!.map((d) => ({ key: docKey(d), data: d.data, version: d.version })),
    );
  }
}, 60_000);

it('has a device start over when the server came back from a backup', async () => {
  const who = await s.person();
  const r = await who.post('/api/sync', { cursor: 5, changes: [] });
  expect([r.status, r.data.error.code]).toEqual([409, 'start-over']);
});
