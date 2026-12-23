import { DOC_KINDS, type Doc, type DocKind, isDocId, isDocKind, isDocument } from '@plumb/core';
import { getDoc, listDocs, setDoc } from './library.ts';
import { cleanSettings, DEFAULT_SETTINGS, type Settings, useSettings } from './settings.ts';

/** One file with everything a person has made, for moving to another browser or keeping safe. */
interface BackupFile {
  app: 'plumb';
  format: 1;
  exportedAt: string;
  settings: Settings;
  documents: Pick<Doc, 'kind' | 'id' | 'data' | 'createdAt' | 'updatedAt'>[];
}

export function writeBackup(now = Date.now()): string {
  const s = useSettings.getState();
  const file: BackupFile = {
    app: 'plumb',
    format: 1,
    exportedAt: new Date(now).toISOString(),
    settings: Object.fromEntries(
      Object.keys(DEFAULT_SETTINGS).map((k) => [k, s[k as keyof Settings]]),
    ) as unknown as Settings,
    documents: DOC_KINDS.flatMap((kind) =>
      listDocs(kind).map(({ id, data, createdAt, updatedAt }) => ({ kind, id, data, createdAt, updatedAt })),
    ),
  };
  return JSON.stringify(file, null, 1);
}

export interface Backup {
  settings: Partial<Settings>;
  documents: Doc[];
  /** Entries that were damaged or made by something else. */
  skipped: number;
  exportedAt: number | null;
}

/** Reads a backup without changing anything. Throws a sentence for the person when the file is not one. */
export function readBackup(text: string): Backup {
  let raw: Partial<BackupFile> | null;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('That file is not a backup. Backups end in .json.');
  }
  if (raw?.app !== 'plumb' || !Array.isArray(raw.documents))
    throw new Error('That file is not a backup from here.');
  if (raw.format !== 1) throw new Error('That backup was made by a newer version. Update the app first.');
  const documents: Doc[] = [];
  let skipped = 0;
  const now = Date.now();
  for (const d of raw.documents as unknown[]) {
    const { kind, id, data, createdAt, updatedAt } = (d ?? {}) as Partial<Doc>;
    if (!isDocKind(kind) || !isDocId(id) || !isDocument(kind, data)) skipped++;
    else {
      // A date from a clock that ran ahead must not win over every later change.
      const at = (t: unknown) => (typeof t === 'number' && t > 0 ? Math.min(t, now) : now);
      documents.push({
        kind,
        id,
        data,
        createdAt: at(createdAt),
        updatedAt: at(updatedAt),
        version: 0,
        dirty: true,
      });
    }
  }
  const exportedAt = Date.parse(String(raw.exportedAt));
  return {
    settings: cleanSettings(raw.settings),
    documents,
    skipped,
    exportedAt: Number.isFinite(exportedAt) ? exportedAt : null,
  };
}

/** Adds what the backup holds. Where both have an item, the one changed last stays. Returns how many were added. */
export function applyBackup(b: Backup): number {
  let added = 0;
  for (const d of b.documents) {
    const mine = getDoc(d.kind, d.id);
    if (mine && mine.updatedAt >= d.updatedAt) continue;
    setDoc({ ...d, version: mine?.version ?? 0 });
    added++;
  }
  useSettings.getState().set(b.settings);
  return added;
}

const NAMES: Record<DocKind, [string, string]> = {
  watchlist: ['watchlist', 'watchlists'],
  portfolio: ['portfolio', 'portfolios'],
  alert: ['alert', 'alerts'],
  screen: ['saved filter', 'saved filters'],
  paper: ['practice account', 'practice accounts'],
  layout: ['chart layout', 'chart layouts'],
  drawing: ['set of drawings', 'sets of drawings'],
};
/** "2 watchlists, 1 portfolio and 3 alerts". Null when there is nothing. */
export function countWords(kinds: readonly DocKind[]): string | null {
  const parts = DOC_KINDS.flatMap((k) => {
    const n = kinds.filter((x) => x === k).length;
    return n ? [`${n} ${NAMES[k][n === 1 ? 0 : 1]}`] : [];
  });
  return parts.length ? new Intl.ListFormat('en-US').format(parts) : null;
}
