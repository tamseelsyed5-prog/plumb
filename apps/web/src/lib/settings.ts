import type { ModePreference } from '@plumb/feeds/client';
import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEMO } from '../config.ts';
import { followTabs, jsonStorage } from './storage.ts';

const CHOICES = {
  theme: ['dark', 'light', 'system'],
  priceColors: ['default', 'accessible', 'east-asia'],
  updateSpeed: ['fast', 'normal', 'saver'],
  dataMode: ['auto', 'live', 'demo'],
} as const satisfies Record<string, readonly string[]>;

export type Theme = (typeof CHOICES.theme)[number];
export type PriceColors = (typeof CHOICES.priceColors)[number];
export type UpdateSpeed = (typeof CHOICES.updateSpeed)[number];

export interface Settings {
  theme: Theme;
  priceColors: PriceColors;
  updateSpeed: UpdateSpeed;
  dataMode: ModePreference;
  /** Show times in UTC instead of the device's zone. */
  utc: boolean;
  /** Tint figures for a moment when they change. */
  flash: boolean;
  /** Ask before placing a paper order. */
  confirmOrders: boolean;
  sound: boolean;
  /** System notifications on this device. They also need the browser's permission. */
  notifications: boolean;
}

export const UPDATE_INTERVAL: Record<UpdateSpeed, number> = { fast: 50, normal: 100, saver: 500 };

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  priceColors: 'default',
  updateSpeed: 'normal',
  dataMode: DEMO ? 'demo' : 'auto',
  utc: false,
  flash: true,
  confirmOrders: false,
  sound: false,
  notifications: true,
};

/** Keeps what is a known setting with a possible value. Files and storage can hold anything. */
export function cleanSettings(raw: unknown): Partial<Settings> {
  if (typeof raw !== 'object' || raw === null) return {};
  return Object.fromEntries(
    Object.entries(raw).filter(([k, v]) => {
      if (!Object.hasOwn(DEFAULT_SETTINGS, k)) return false;
      const choices: readonly unknown[] | undefined = (CHOICES as Record<string, readonly string[]>)[k];
      return choices ? choices.includes(v) : typeof v === typeof DEFAULT_SETTINGS[k as keyof Settings];
    }),
  );
}

export const useSettings = create<Settings & { set(patch: Partial<Settings>): void }>()(
  persist((set) => ({ ...DEFAULT_SETTINGS, set: (patch) => set(patch) }), {
    name: 'plumb.settings',
    version: 1,
    storage: jsonStorage(),
    partialize: ({ set: _, ...s }) => s as Settings & { set(patch: Partial<Settings>): void },
    merge: (saved, current) => ({ ...current, ...cleanSettings(saved) }),
  }),
);

followTabs(useSettings);

const lightQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
const resolve = (t: Theme): 'dark' | 'light' =>
  t === 'system' ? (lightQuery?.matches ? 'light' : 'dark') : t;

const themeListeners = new Set<() => void>();
let applied = '';
function applyTheme(): void {
  const { theme, priceColors } = useSettings.getState();
  const root = document.documentElement;
  const next = resolve(theme);
  if (applied === `${next}/${priceColors}`) return;
  applied = `${next}/${priceColors}`;
  root.dataset.theme = next;
  root.dataset.price = priceColors;
  // The page around the demo sets this along with its theme. It would win over the style sheet.
  if (DEMO) root.style.colorScheme = next;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', next === 'light' ? '#ffffff' : '#0f1011');
  for (const l of themeListeners) l();
}

/** Keeps the page in step with the setting and, for "system", with the device. */
export function startTheme(): void {
  if (DEMO) takeTheme();
  applyTheme();
  useSettings.subscribe(applyTheme);
  lightQuery?.addEventListener('change', applyTheme);
  if (DEMO)
    new MutationObserver(takeTheme).observe(document.documentElement, { attributeFilter: ['data-theme'] });
}

/** A page that shows the demo inside its own can give it a theme, or take it away: then the device decides. */
function takeTheme(): void {
  const given = document.documentElement.dataset.theme as 'dark' | 'light' | undefined;
  if (given === resolve(useSettings.getState().theme)) return;
  applied = '';
  useSettings.setState({ theme: given ?? 'system' });
}

/** Runs after colors have changed. For canvases drawn outside React. */
export function onTheme(cb: () => void): () => void {
  themeListeners.add(cb);
  return () => themeListeners.delete(cb);
}

const themeKey = () => `${document.documentElement.dataset.theme}/${document.documentElement.dataset.price}`;
/** Changes whenever colors do. For canvases, which cannot follow CSS variables on their own. */
export const useThemeKey = (): string => useSyncExternalStore(onTheme, themeKey);

export const isLight = (): boolean => document.documentElement.dataset.theme === 'light';

/** Reads design tokens as concrete colors, always with six digits: the build shortens `#ffffff` to `#fff`. */
export function token(name: string): string {
  const color = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return color.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3');
}
