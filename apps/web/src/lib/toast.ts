import { create } from 'zustand';

export interface ToastItem {
  id: number;
  title: string;
  detail?: string;
  tone: 'neutral' | 'up' | 'down' | 'error';
  action?: { label: string; run(): void };
  /** Milliseconds, or null to stay until dismissed. */
  duration: number | null;
}

export const useToasts = create<{ items: ToastItem[] }>()(() => ({ items: [] }));

let next = 1;
const MAX = 4;

export function toast(title: string, opts: Partial<Omit<ToastItem, 'id' | 'title'>> = {}): number {
  const item: ToastItem = {
    tone: 'neutral',
    // Something to act on needs longer than something to notice.
    duration: opts.action ? 8_000 : 4_500,
    ...opts,
    id: next++,
    title,
  };
  useToasts.setState((s) => ({ items: [...s.items, item].slice(-MAX) }));
  return item.id;
}
export const dismissToast = (id: number): void =>
  useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }));
