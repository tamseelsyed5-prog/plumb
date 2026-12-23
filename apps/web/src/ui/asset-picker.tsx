import type { AssetProfile } from '@plumb/core';
import { clsx } from 'clsx';
import { ChevronDown, Search } from 'lucide-react';
import { type KeyboardEvent, useId, useMemo, useRef, useState } from 'react';
import { useUniverse } from '../lib/market.ts';
import { searchAssets } from '../lib/search.ts';
import { AssetIcon } from './asset.tsx';
import { Button } from './button.tsx';
import { Popover, PopoverBody, PopoverTrigger } from './overlay.tsx';

/** Chooses one asset. Type to search, or take one of the largest straight from the list. */
export function AssetPicker({
  value,
  onChange,
  allow,
  label = 'Asset',
  size = 'md',
  className,
}: {
  value: string;
  onChange(base: string): void;
  /** Limits the choice, e.g. to assets with futures. Best first: this is also the order of the list. */
  allow?: readonly string[];
  label?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const all = useUniverse().data?.data;
  const current = all?.find((a) => a.base === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size={size} className={className} aria-label={`${label}: ${value}. Choose another`}>
          <AssetIcon base={value} src={current?.imageUrl} size={size === 'sm' ? 16 : 18} />
          <span className="font-semibold">{value}</span>
          <ChevronDown size={14} className="text-ink-3" />
        </Button>
      </PopoverTrigger>
      <PopoverBody className="w-64 p-0!" align="end">
        <Choices
          all={all ?? []}
          allow={allow}
          value={value}
          onPick={(base) => {
            setOpen(false);
            onChange(base);
          }}
        />
      </PopoverBody>
    </Popover>
  );
}

function Choices({
  all,
  allow,
  value,
  onPick,
}: {
  all: AssetProfile[];
  allow?: readonly string[];
  value: string;
  onPick(base: string): void;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const pool = useMemo(() => {
    if (!allow) return all;
    const by = new Map(all.map((a) => [a.base, a]));
    return allow.flatMap((b) => by.get(b) ?? []);
  }, [all, allow]);
  const shown = useMemo(
    () => (query.trim() ? searchAssets(pool, query, 30) : pool.slice(0, 40)),
    [pool, query],
  );

  const move = (to: number) => {
    const next = Math.max(0, Math.min(shown.length - 1, to));
    setActive(next);
    list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
  };
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      move(active + step);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = shown[active];
      if (pick) onPick(pick.base);
    }
  };
  return (
    <>
      <div className="flex h-10 items-center gap-2 border-b px-3 coarse:h-12">
        <Search size={15} className="shrink-0 text-ink-3" />
        <input
          // biome-ignore lint/a11y/noAutofocus: the person has just opened the list to search it.
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={id}
          aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
          aria-label="Search assets"
          placeholder="Search assets"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
        />
      </div>
      <div
        ref={list}
        id={id}
        role="listbox"
        aria-label="Assets"
        className="max-h-72 overflow-y-auto overscroll-contain p-1"
      >
        {shown.map((a, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled by the input, which keeps the focus.
          <div
            key={a.base}
            id={`${id}-${i}`}
            role="option"
            tabIndex={-1}
            aria-selected={a.base === value}
            className={clsx(
              'flex h-8.5 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm coarse:h-11',
              i === active && 'bg-s2',
            )}
            onPointerMove={() => i !== active && setActive(i)}
            onClick={() => onPick(a.base)}
          >
            <AssetIcon base={a.base} src={a.imageUrl} size={18} />
            <span className={clsx('font-medium', a.base === value && 'font-semibold')}>{a.base}</span>
            <span className="min-w-0 truncate text-ink-3">{a.name}</span>
          </div>
        ))}
        {!shown.length && (
          <p className="px-2 py-6 text-center text-ink-2 text-sm">Nothing matches “{query}”.</p>
        )}
      </div>
    </>
  );
}
