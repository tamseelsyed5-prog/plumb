import { type DocChange, type DocKind, MAX_CHANGES, type SyncResponse } from '@plumb/core';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tables } from '../src/db/index.ts';
import { alertRule, createTestServer, type TestServer } from './support.ts';

let s: TestServer;
beforeAll(async () => {
  s = await createTestServer();
});
afterAll(() => s.close());

const change = (kind: DocKind, id: string, data: unknown, base = 0, updatedAt = 1_000): DocChange =>
  ({ kind, id, base, data, createdAt: 1_000, updatedAt }) as DocChange;
const list = (name: string, ...bases: string[]) => ({ name, bases });

const device = (who: Awaited<ReturnType<TestServer['person']>>) => ({
  sync: async (cursor: number, ...changes: DocChange[]): Promise<SyncResponse> => {
    const r = await who.post('/api/sync', { cursor, changes });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    return r.data;
  },
});

describe('sync', () => {
  it('carries a change from one device to another', async () => {
    const d = device(await s.person());
    const a = await d.sync(0, change('watchlist', 'majors', list('Majors', 'BTC')));
    expect(a.saved).toEqual([{ kind: 'watchlist', id: 'majors', version: 1 }]);
    // Not echoed to whoever sent it.
    expect(a.documents).toEqual([]);
    expect(a.cursor).toBe(1);
    const b = await d.sync(0);
    expect(b.documents).toEqual([
      {
        kind: 'watchlist',
        id: 'majors',
        version: 1,
        data: list('Majors', 'BTC'),
        createdAt: 1_000,
        updatedAt: 1_000,
      },
    ]);
    expect(await d.sync(b.cursor)).toMatchObject({ documents: [], cursor: 1, more: false });
  });

  it('refuses to overwrite what another device changed, and says what stands there', async () => {
    const d = device(await s.person());
    await d.sync(0, change('watchlist', 'x', list('First')));
    const phone = await d.sync(1, change('watchlist', 'x', list('From the phone'), 1));
    expect(phone.saved[0]!.version).toBe(2);
    const laptop = await d.sync(1, change('watchlist', 'x', list('From the laptop'), 1));
    expect(laptop.saved).toEqual([]);
    expect(laptop.documents).toMatchObject([{ id: 'x', version: 2, data: { name: 'From the phone' } }]);
    const again = await d.sync(laptop.cursor, change('watchlist', 'x', list('Settled'), 2));
    expect(again.saved).toHaveLength(1);
  });

  it('sends back the obstacle even when the device should already know it', async () => {
    const d = device(await s.person());
    await d.sync(0, change('watchlist', 'x', list('There')));
    const r = await d.sync(1, change('watchlist', 'x', list('Mine'), 0));
    expect(r.saved).toEqual([]);
    expect(r.documents).toMatchObject([{ id: 'x', data: { name: 'There' } }]);
  });

  it('tells other devices about a removal, but not new ones', async () => {
    const d = device(await s.person());
    await d.sync(0, change('watchlist', 'x', list('Soon gone')), change('watchlist', 'y', list('Stays')));
    await d.sync(1, change('watchlist', 'x', null, 1));
    expect((await d.sync(1)).documents).toMatchObject([{ id: 'x', data: null, version: 2 }]);
    expect((await d.sync(0)).documents.map((x) => x.id)).toEqual(['y']);
    // The same id can be used again.
    expect((await d.sync(2, change('watchlist', 'x', list('Back')))).saved).toHaveLength(1);
  });

  it('keeps accounts apart', async () => {
    const a = device(await s.person());
    const b = device(await s.person());
    await a.sync(0, change('watchlist', 'x', list('Private')));
    expect((await b.sync(0)).documents).toEqual([]);
    expect((await b.sync(0, change('watchlist', 'x', list('Other')))).saved).toHaveLength(1);
    expect((await a.sync(0)).documents[0]!.data).toMatchObject({ name: 'Private' });
  });

  it('saves the good items of a request and names the bad ones', async () => {
    const d = device(await s.person());
    const r = await d.sync(
      0,
      change('watchlist', 'fine', list('Fine')),
      change('watchlist', 'broken', { name: 'No list' }),
      change('nonsense' as DocKind, 'x', {}),
      change('watchlist', '__proto__', list('Trick')),
      change('drawing', 'big', { base: 'BTC', document: { pad: 'x'.repeat(600_000) } }),
    );
    expect(r.saved.map((x) => x.id)).toEqual(['fine']);
    expect(r.refused.map((x) => [x.id, x.reason])).toEqual([
      ['broken', 'invalid'],
      ['x', 'invalid'],
      ['__proto__', 'invalid'],
      ['big', 'invalid'],
    ]);
  });

  it('serves a large account in pages that never split one sync', async () => {
    const who = await s.person();
    const d = device(who);
    for (let i = 0; i < 12; i++)
      await d.sync(
        0,
        ...Array.from({ length: MAX_CHANGES }, (_, j) =>
          change('screen', `s${i}-${j}`, { id: 'x', name: `${i}/${j}`, filters: [] }),
        ),
      );
    const seen = new Set<string>();
    let cursor = 0;
    let pages = 0;
    for (let more = true; more; pages++) {
      const r: SyncResponse = await d.sync(cursor);
      for (const doc of r.documents) seen.add(doc.id);
      expect(r.cursor).toBeGreaterThan(cursor);
      ({ cursor, more } = r);
    }
    expect(seen.size).toBe(1_200);
    expect(pages).toBe(3);
  });

  it('loses nothing when devices write at the same moment', async () => {
    const d = device(await s.person());
    const all = await Promise.all(
      Array.from({ length: 20 }, (_, i) => d.sync(0, change('watchlist', `w${i}`, list(`List ${i}`)))),
    );
    expect(new Set(all.map((r) => r.saved[0]!.version)).size).toBe(20);
    expect((await d.sync(0)).documents).toHaveLength(20);
  });

  it('does not let a clock that runs ahead win forever', async () => {
    const d = device(await s.person());
    await d.sync(0, change('watchlist', 'x', list('From 2099'), 0, Date.UTC(2099, 0)));
    expect((await d.sync(0)).documents[0]!.updatedAt).toBeLessThanOrEqual(Date.now());
  });

  it('needs a session and a well-formed request', async () => {
    expect((await s.browser().post('/api/sync', { cursor: 0, changes: [] })).status).toBe(401);
    const who = await s.person();
    expect((await who.post('/api/sync', { cursor: -1, changes: [] })).status).toBe(400);
    expect(
      (await who.post('/api/sync', { cursor: 0, changes: Array(MAX_CHANGES + 1).fill({}) })).status,
    ).toBe(400);
  });

  it('disappears with the account', async () => {
    const who = await s.person();
    await device(who).sync(0, change('watchlist', 'x', list('Mine')));
    expect((await who.post('/api/auth/delete-user', { password: 'correct horse' })).status).toBe(200);
    const left = await s.db
      .select()
      .from(tables.userDocument)
      .where(sql`${tables.userDocument.userId} = ${who.id}`);
    expect(left).toEqual([]);
    expect((await who.get('/api/me')).data.user).toBeNull();
  });
});

describe('sync with plans', () => {
  let paid: TestServer;
  beforeAll(async () => {
    paid = await createTestServer({ env: { BILLING_MODE: 'subscription' } });
  });
  afterAll(() => paid.close());

  it('holds new items to the plan and never touches old ones', async () => {
    const who = await paid.person();
    const d = device(who);
    const r = await d.sync(0, ...['a', 'b', 'c'].map((id) => change('watchlist', id, list(id))));
    // Free allows two.
    expect(r.saved.map((x) => x.id)).toEqual(['a', 'b']);
    expect(r.refused).toEqual([{ kind: 'watchlist', id: 'c', reason: 'limit' }]);
    // Editing one that exists is always fine, and removing one makes room.
    expect((await d.sync(1, change('watchlist', 'a', list('renamed'), 1))).saved).toHaveLength(1);
    const swap = await d.sync(2, change('watchlist', 'b', null, 1), change('watchlist', 'c', list('c')));
    expect(swap.saved.map((x) => x.id)).toEqual(['b', 'c']);
  });

  it('counts only alerts that are switched on', async () => {
    const d = device(await paid.person());
    const five = Array.from({ length: 5 }, (_, i) => change('alert', `a${i}`, alertRule({ id: `a${i}` })));
    expect((await d.sync(0, ...five)).saved).toHaveLength(5);
    const off = await d.sync(1, change('alert', 'off', alertRule({ id: 'off', enabled: false })));
    expect(off.saved).toHaveLength(1);
    const on = await d.sync(2, change('alert', 'off', alertRule({ id: 'off' }), 2));
    expect(on.refused).toEqual([{ kind: 'alert', id: 'off', reason: 'limit' }]);
  });
});
