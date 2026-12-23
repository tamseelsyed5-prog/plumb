import { formatPercent, formatUsdPrice } from '@plumb/core';
import { clsx } from 'clsx';
import { Moon, Search, Sun } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { create } from 'zustand';
import { FAVORITES, getDoc } from '../lib/library.ts';
import { useUniverse } from '../lib/market.ts';
import { searchAssets } from '../lib/search.ts';
import { isLight, useSettings } from '../lib/settings.ts';
import { ticks } from '../lib/ticks.ts';
import { AssetIcon } from '../ui/asset.tsx';
import { Signed } from '../ui/figure.tsx';
import { NAV, SETTINGS } from './nav.ts';

const useSearch = create<{ open: boolean }>()(() => ({ open: false }));
export const openSearch = (): void => useSearch.setState({ open: true });
const close = (): void => useSearch.setState({ open: false });

interface Entry {
  id: string;
  group: string;
  content: ReactNode;
  run(alternate: boolean): void;
}

export function CommandPalette() {
  const open = useSearch((s) => s.open);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable="true"]');
      if (
        (e.key === 'k' && (e.metaKey || e.ctrlKey)) ||
        (e.key === '/' && !typing && !location.pathname.startsWith('/chart'))
      ) {
        e.preventDefault();
        useSearch.setState((s) => ({ open: !s.open }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <D.Root open={open} onOpenChange={(o) => useSearch.setState({ open: o })}>
      <D.Portal>
        <D.Overlay className="fade fixed inset-0 z-60 bg-scrim" />
        <D.Content
          aria-describedby={undefined}
          className="pop fixed inset-x-0 top-0 z-70 flex max-h-dvh flex-col bg-s1 shadow-float outline-none max-sm:pt-[env(safe-area-inset-top)] sm:inset-x-auto sm:top-[12vh] sm:left-1/2 sm:max-h-[70vh] sm:w-140 sm:-translate-x-1/2 sm:rounded-lg max-sm:h-dvh"
        >
          <D.Title className="sr-only">Search markets and pages</D.Title>
          <Palette />
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function Palette() {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const universe = useUniverse().data?.data;
  const navigate = useNavigate();
  const onChart = useLocation().pathname.startsWith('/chart');

  const entries = useMemo<Entry[]>(() => {
    const go = (to: string) => () => {
      navigate(to);
      close();
    };
    const q = query.trim().toLowerCase();
    const starred = getDoc('watchlist', FAVORITES)?.data.bases ?? [];
    const found = q
      ? searchAssets(universe ?? [], q, 12)
      : [
          ...starred.map((b) => universe?.find((a) => a.base === b)).filter((a) => a !== undefined),
          ...(universe ?? []).filter((a) => !starred.includes(a.base)),
        ].slice(0, 8);
    const assets = found.map(
      (a): Entry => ({
        id: `a-${a.base}`,
        group: q ? 'Markets' : starred.length ? 'Watchlist and largest' : 'Largest markets',
        content: (
          <>
            <AssetIcon base={a.base} src={a.imageUrl} size={22} />
            <span className="font-medium">{a.base}</span>
            <span className="min-w-0 truncate text-ink-3">{a.name}</span>
            <span className="num ml-auto flex shrink-0 gap-3">
              {formatUsdPrice(ticks.get(a.base)?.price ?? a.price)}
              <Signed
                value={ticks.get(a.base)?.change24h ?? a.change24h}
                format={formatPercent}
                className="w-15 text-right"
              />
            </span>
          </>
        ),
        run: (alt) => go(alt !== onChart ? `/chart/${a.base}` : `/asset/${a.base}`)(),
      }),
    );
    const pages = [...NAV, SETTINGS]
      .filter((n) => !q || n.label.toLowerCase().includes(q))
      .map(
        (n): Entry => ({
          id: `p-${n.to}`,
          group: 'Go to',
          content: (
            <>
              <n.icon size={16} className="mx-0.75 text-ink-3" />
              {n.label}
            </>
          ),
          run: go(n.to),
        }),
      );
    const light = isLight();
    const actions: Entry[] = [
      {
        id: 'x-theme',
        group: 'Actions',
        content: (
          <>
            {light ? (
              <Moon size={16} className="mx-0.75 text-ink-3" />
            ) : (
              <Sun size={16} className="mx-0.75 text-ink-3" />
            )}
            Use {light ? 'dark' : 'light'} theme
          </>
        ),
        run: () => {
          useSettings.getState().set({ theme: light ? 'dark' : 'light' });
          close();
        },
      },
    ].filter(() => !q || 'theme dark light'.includes(q));
    return [...assets, ...pages, ...actions];
  }, [query, universe, navigate, onChart]);

  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && entries.length) {
      e.preventDefault();
      setActive((a) => (a + step + entries.length) % entries.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      entries[active]?.run(e.metaKey || e.ctrlKey);
    }
  };

  let group = '';
  return (
    <>
      <div className="flex h-13 shrink-0 items-center gap-3 border-b px-4">
        <Search size={17} className="text-ink-3" />
        <input
          // biome-ignore lint/a11y/noAutofocus: the person has just asked to search.
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={entries[active] ? `palette-${entries[active].id}` : undefined}
          aria-label="Search markets and pages"
          placeholder="Search markets and pages"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent outline-none"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
        />
        <D.Close className="hit text-ink-2 text-sm sm:hidden">Cancel</D.Close>
      </div>
      <div
        ref={list}
        id="palette-list"
        role="listbox"
        aria-label="Results"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 text-sm"
      >
        {entries.length === 0 && (
          <p className="px-3 py-10 text-center text-ink-2">Nothing matches “{query}”.</p>
        )}
        {entries.map((e, i) => {
          const heading = e.group !== group;
          group = e.group;
          return (
            <div key={e.id}>
              {heading && <p className="px-2.5 pt-2.5 pb-1 text-2xs text-ink-3">{e.group}</p>}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled by the input, which keeps the focus. */}
              <div
                id={`palette-${e.id}`}
                data-index={i}
                role="option"
                tabIndex={-1}
                aria-selected={i === active}
                className={clsx(
                  'flex h-10 cursor-pointer items-center gap-2.5 rounded-md px-2.5',
                  i === active && 'bg-s2',
                )}
                onPointerMove={() => setActive(i)}
                onClick={(ev) => e.run(ev.metaKey || ev.ctrlKey)}
              >
                {e.content}
              </div>
            </div>
          );
        })}
      </div>
      <footer className="hidden shrink-0 gap-4 border-t px-4 py-2 text-2xs text-ink-3 sm:flex">
        <span>↑ ↓ to move</span>
        <span>Enter to open {onChart ? 'in the chart' : 'the asset'}</span>
        <span>
          {navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'} Enter for{' '}
          {onChart ? 'the asset' : 'the chart'}
        </span>
      </footer>
    </>
  );
}
