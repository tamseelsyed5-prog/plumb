import type { PersistStorage } from 'zustand/middleware';

/** Private windows, embedded frames and full disks can all refuse storage. The app keeps working from memory. */
const memory = new Map<string, string>();

export const storage = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key) ?? memory.get(key) ?? null;
    } catch {
      return memory.get(key) ?? null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
      memory.delete(key);
    } catch {
      memory.set(key, value);
    }
  },
  /** Forgets everything the app has stored on this device. */
  clear(prefix: string): void {
    for (const k of memory.keys()) if (k.startsWith(prefix)) memory.delete(k);
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k);
    } catch {
      // Nothing was stored.
    }
  },
  remove(key: string): void {
    memory.delete(key);
    try {
      localStorage.removeItem(key);
    } catch {
      // Nothing was stored.
    }
  },
};

/** Takes over what another tab has just saved. */
export function followTabs(store: {
  persist: { getOptions(): { name?: string }; rehydrate(): unknown };
}): void {
  if (typeof window === 'undefined') return;
  const { name } = store.persist.getOptions();
  window.addEventListener('storage', (e) => {
    if (e.key === name) void store.persist.rehydrate();
  });
}

/** Zustand persistence over the wrapper above. A corrupt entry is dropped rather than breaking the start. */
export const jsonStorage = <T>(): PersistStorage<T> => ({
  getItem: (key) => {
    const raw = storage.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      storage.remove(key);
      return null;
    }
  },
  setItem: (key, value) => storage.set(key, JSON.stringify(value)),
  removeItem: (key) => storage.remove(key),
});
