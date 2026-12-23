// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { applyBackup, countWords, readBackup, writeBackup } from '../src/lib/backup.ts';
import { getDoc, listDocs, putDoc, removeDoc, restoreDoc, useLibrary } from '../src/lib/library.ts';
import { cleanSettings, DEFAULT_SETTINGS, useSettings } from '../src/lib/settings.ts';

const reset = () => {
  for (const kind of ['watchlist', 'portfolio'] as const)
    for (const d of listDocs(kind)) removeDoc(kind, d.id);
  useSettings.setState(DEFAULT_SETTINGS);
};
beforeEach(reset);

describe('library', () => {
  it('keeps a tombstone only for what the server knows', () => {
    putDoc('watchlist', 'a', { name: 'A', bases: ['BTC'] });
    removeDoc('watchlist', 'a');
    expect(useLibrary.getState().docs.watchlist.a).toBeUndefined();
    putDoc('watchlist', 'b', { name: 'B', bases: [] });
    useLibrary.setState((s) => ({
      docs: { ...s.docs, watchlist: { b: { ...s.docs.watchlist.b!, version: 3, dirty: false } } },
    }));
    const before = getDoc('watchlist', 'b')!;
    removeDoc('watchlist', 'b');
    expect(useLibrary.getState().docs.watchlist.b).toMatchObject({ deleted: true, dirty: true, version: 3 });
    expect(getDoc('watchlist', 'b')).toBeUndefined();
    restoreDoc(before);
    expect(getDoc('watchlist', 'b')).toMatchObject({ dirty: true, version: 3, data: { name: 'B' } });
  });
});

describe('backup', () => {
  it('brings everything back', () => {
    putDoc('watchlist', 'one', { name: 'Majors', bases: ['BTC', 'ETH'] });
    putDoc('portfolio', 'two', { name: 'Mine', transactions: [] });
    useSettings.getState().set({ theme: 'light', utc: true });
    const file = writeBackup();
    reset();
    expect(getDoc('watchlist', 'one')).toBeUndefined();
    const backup = readBackup(file);
    expect(backup.skipped).toBe(0);
    expect(applyBackup(backup)).toBe(2);
    expect(getDoc('watchlist', 'one')?.data).toEqual({ name: 'Majors', bases: ['BTC', 'ETH'] });
    expect(useSettings.getState()).toMatchObject({ theme: 'light', utc: true });
  });

  it('never replaces something newer', () => {
    putDoc('watchlist', 'one', { name: 'Old', bases: [] });
    const backup = readBackup(writeBackup());
    putDoc('watchlist', 'one', { name: 'New', bases: [] });
    useLibrary.setState((s) => ({
      docs: { ...s.docs, watchlist: { one: { ...s.docs.watchlist.one!, updatedAt: Date.now() + 5 } } },
    }));
    expect(applyBackup(backup)).toBe(0);
    expect(getDoc('watchlist', 'one')?.data.name).toBe('New');
  });

  it('leaves out damaged entries and says how many', () => {
    const file = JSON.stringify({
      app: 'plumb',
      format: 1,
      exportedAt: '2026-01-01T00:00:00Z',
      settings: { theme: 'pink', utc: true, evil: 1 },
      documents: [
        { kind: 'watchlist', id: 'x', data: { name: 'Fine', bases: [] }, createdAt: 1, updatedAt: 9e15 },
        { kind: 'watchlist', id: '../x', data: { name: 'Bad id', bases: [] } },
        { kind: 'nonsense', id: 'y', data: {} },
        null,
      ],
    });
    const b = readBackup(file);
    expect(b.documents).toHaveLength(1);
    expect(b.documents[0]!.updatedAt).toBeLessThanOrEqual(Date.now());
    expect(b.skipped).toBe(3);
    expect(b.settings).toEqual({ utc: true });
  });

  it('refuses other files with a sentence', () => {
    expect(() => readBackup('hello')).toThrow(/not a backup/);
    expect(() => readBackup('{"app":"other","documents":[]}')).toThrow(/not a backup/);
    expect(() => readBackup('null')).toThrow(/not a backup/);
    expect(() => readBackup('{"app":"plumb","format":2,"documents":[]}')).toThrow(/newer version/);
  });
});

it('counts in words', () => {
  expect(countWords([])).toBeNull();
  expect(countWords(['alert'])).toBe('1 alert');
  expect(countWords(['alert', 'watchlist', 'watchlist', 'screen'])).toBe(
    '2 watchlists, 1 alert, and 1 saved filter',
  );
});

it('cleanSettings keeps only known settings with possible values', () => {
  expect(cleanSettings({ theme: 'light', updateSpeed: 'warp', flash: 'yes', sound: true })).toEqual({
    theme: 'light',
    sound: true,
  });
  expect(cleanSettings('x')).toEqual({});
});
