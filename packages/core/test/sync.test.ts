import { describe, expect, it } from 'vitest';
import {
  applyAnswer,
  type Doc,
  type DocKind,
  MAX_CHANGES,
  mergeDocuments,
  nextBatch,
  reconcile,
  type StoredDoc,
} from '../src/index.ts';

const at = (data: unknown, updatedAt: number) => ({ data, updatedAt }) as never;
const tx = (id: string, time: number, quantity = 1) => ({ id, time, quantity });
const doc = (over: Partial<Doc>, kind: DocKind = 'watchlist'): Doc => ({
  kind,
  id: 'x',
  data: { name: 'Mine', bases: [] },
  createdAt: 1,
  updatedAt: 10,
  version: 3,
  dirty: false,
  ...over,
});
const stored = (over: Partial<StoredDoc>, kind: DocKind = 'watchlist'): StoredDoc => ({
  kind,
  id: 'x',
  data: { name: 'Theirs', bases: [] },
  createdAt: 1,
  updatedAt: 20,
  version: 5,
  ...over,
});

describe('merging two versions of a document', () => {
  it('takes the later edit, whichever side it is on', () => {
    const [a, b] = [at({ name: 'Old', bases: ['BTC'] }, 1), at({ name: 'New', bases: [] }, 2)];
    expect(mergeDocuments('watchlist', a, b)).toEqual({ name: 'New', bases: [] });
    expect(mergeDocuments('watchlist', b, a)).toEqual({ name: 'New', bases: [] });
  });
  it('keeps every transaction either side has seen', () => {
    const a = at({ name: 'Mine', transactions: [tx('1', 10), tx('2', 20)] }, 5);
    const b = at({ name: 'Renamed', transactions: [tx('3', 15), tx('1', 10, 9)] }, 9);
    expect(mergeDocuments('portfolio', a, b)).toEqual({
      name: 'Renamed',
      transactions: [tx('1', 10, 9), tx('3', 15), tx('2', 20)],
    });
  });
});

describe('what the server says about a document', () => {
  it('is taken as it is when nothing changed here', () => {
    expect(reconcile(undefined, stored({}))).toMatchObject({ version: 5, dirty: false });
    expect(reconcile(doc({}), stored({}))).toMatchObject({ data: { name: 'Theirs' }, version: 5 });
    expect(reconcile(doc({}), stored({ data: null }))).toBeUndefined();
    expect(reconcile(undefined, stored({ data: null }))).toBeUndefined();
  });
  it('is ignored when it is older than what is here', () => {
    const mine = doc({ version: 6 });
    expect(reconcile(mine, stored({}))).toBe(mine);
  });
  it('gives way to a later edit, which is sent again', () => {
    expect(reconcile(doc({ dirty: true, updatedAt: 30 }), stored({}))).toEqual(
      doc({ dirty: true, updatedAt: 30, version: 5 }),
    );
    expect(reconcile(doc({ dirty: true, updatedAt: 15 }), stored({}))).toMatchObject({
      data: { name: 'Theirs' },
      dirty: false,
    });
  });
  it('settles without another round when both sides say the same', () => {
    const data = { bases: ['BTC'], name: 'Same' } as never;
    const mine = doc({ dirty: true, updatedAt: 30, data: { name: 'Same', bases: ['BTC'] } });
    expect(reconcile(mine, stored({ data }))).toMatchObject({ dirty: false, version: 5 });
  });
  it('lets the later of an edit and a removal win', () => {
    const removed = stored({ data: null });
    expect(reconcile(doc({ dirty: true, updatedAt: 15 }), removed)).toBeUndefined();
    expect(reconcile(doc({ dirty: true, updatedAt: 30 }), removed)).toMatchObject({
      dirty: true,
      version: 5,
    });
    const mine = { dirty: true, deleted: true };
    expect(reconcile(doc({ ...mine, updatedAt: 15 }), stored({}))).toMatchObject({ dirty: false });
    expect(reconcile(doc({ ...mine, updatedAt: 30 }), stored({}))).toMatchObject({
      deleted: true,
      version: 5,
    });
  });
  it('never removes a portfolio someone is still adding to', () => {
    const data = { name: 'P', transactions: [tx('1', 1)] } as never;
    const p = (over: Partial<Doc>) => doc({ data, dirty: true, updatedAt: 15, ...over }, 'portfolio');
    expect(reconcile(p({}), stored({ data: null }, 'portfolio'))).toMatchObject({ dirty: true, version: 5 });
    expect(reconcile(p({ deleted: true, updatedAt: 30 }), stored({ data }, 'portfolio'))).toMatchObject({
      dirty: false,
    });
  });
});

describe('an answer that arrives while someone keeps working', () => {
  const sent = doc({ dirty: true, version: 0 });
  const saved = [{ kind: 'watchlist' as const, id: 'x', version: 7 }];
  const after = (now: Doc[]) => applyAnswer(now, [sent], { saved, documents: [] }, 99);
  it('settles what was sent', () => {
    expect(after([sent])).toEqual([{ ...sent, version: 7, dirty: false }]);
  });
  it('keeps an edit made in the meantime', () => {
    const newer = { ...sent, updatedAt: 50 };
    expect(after([newer])).toEqual([{ ...newer, version: 7 }]);
  });
  it('remembers a removal made in the meantime', () => {
    expect(after([])).toEqual([{ ...sent, version: 7, deleted: true, updatedAt: 99 }]);
  });
  it('forgets a removal once the server knows', () => {
    const gone = { ...sent, version: 3, deleted: true };
    expect(applyAnswer([gone], [gone], { saved, documents: [] }, 99)).toEqual([]);
  });
});

it('splits long lists of changes by number and by size', () => {
  const many = Array.from({ length: MAX_CHANGES + 5 }, (_, i) => doc({ id: `${i}` }));
  expect(nextBatch(many)).toHaveLength(MAX_CHANGES);
  const large = Array.from({ length: 5 }, () => doc({ data: { name: 'x'.repeat(1_500_000), bases: [] } }));
  expect(nextBatch(large)).toHaveLength(2);
  expect(nextBatch([doc({ data: { name: 'x'.repeat(5_000_000), bases: [] } })])).toHaveLength(1);
  expect(nextBatch([])).toEqual([]);
});
