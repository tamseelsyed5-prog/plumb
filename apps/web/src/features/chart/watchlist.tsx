import { isRiskAsset, type MarketRow, sortRows } from '@plumb/core';
import { clsx } from 'clsx';
import { ArrowDown, ArrowUp, Ellipsis, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { FAVORITES, newId, putDoc, removeDoc, restoreDoc, toggleInList, useDocs } from '../../lib/library.ts';
import { useRows } from '../../lib/market.ts';
import { searchAssets } from '../../lib/search.ts';
import { toast } from '../../lib/toast.ts';
import { AssetIcon } from '../../ui/asset.tsx';
import { Button, IconButton } from '../../ui/button.tsx';
import { Input, Select } from '../../ui/controls.tsx';
import { Empty } from '../../ui/feedback.tsx';
import { LiveChange, LivePrice } from '../../ui/figure.tsx';
import { hasRoom } from '../../ui/gate.tsx';
import { NameDialog } from '../../ui/name-dialog.tsx';
import { Menu, MenuBody, MenuItem, MenuTrigger } from '../../ui/overlay.tsx';
import { setDesk, useDesk } from './state.ts';

const TOP = 'top';
type SortKey = 'list' | 'price' | 'change24h';

/** Lists beside the chart. A click puts the asset on the chart. */
export function Watchlist({ active }: { active: string | undefined }) {
  const id = useDesk((s) => s.watchlistId);
  const lists = useDocs('watchlist');
  const list = lists.find((l) => l.id === id);
  const { rows } = useRows(4_000);
  const navigate = useNavigate();
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'list', dir: 'desc' });
  const [query, setQuery] = useState('');
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null);

  const shown = useMemo(() => {
    if (!rows) return [];
    let pool: MarketRow[];
    if (id === TOP) pool = sortRows(rows.filter(isRiskAsset), 'volume24h', 'desc').slice(0, 60);
    else {
      const by = new Map(rows.map((r) => [r.base, r]));
      pool = (list?.data.bases ?? []).flatMap((b) => by.get(b) ?? []);
    }
    return sort.key === 'list' ? pool : sortRows(pool, sort.key, sort.dir);
  }, [rows, id, list, sort]);
  const found = useMemo(() => (query && rows ? searchAssets(rows, query, 6) : []), [query, rows]);

  const head = (key: SortKey, label: string, className?: string) => (
    <button
      type="button"
      className={clsx(
        'inline-flex items-center gap-0.5 hoverable:hover:text-ink',
        sort.key === key && 'text-ink',
        className,
      )}
      onClick={() => setSort((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }))}
    >
      {label}
      {sort.key === key &&
        key !== 'list' &&
        (sort.dir === 'desc' ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
    </button>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 px-3 py-2">
        <Select
          compact
          aria-label="List"
          className="min-w-0"
          value={list || id === TOP ? id : FAVORITES}
          onChange={(e) => setDesk({ watchlistId: e.target.value })}
        >
          {!lists.some((l) => l.id === FAVORITES) && <option value={FAVORITES}>Watchlist</option>}
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.data.name}
            </option>
          ))}
          <option value={TOP}>Most traded</option>
        </Select>
        <span className="ml-auto" />
        <Menu>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label="List options"
              className="hit inline-flex size-7 items-center justify-center rounded-md text-ink-2 hoverable:hover:bg-s2"
            >
              <Ellipsis size={16} />
            </button>
          </MenuTrigger>
          <MenuBody>
            <MenuItem onSelect={() => hasRoom('watchlists', lists.length, navigate) && setNaming('new')}>
              <Plus size={15} />
              New list
            </MenuItem>
            {list && (
              <MenuItem onSelect={() => setNaming('rename')}>
                <Pencil size={15} />
                Rename
              </MenuItem>
            )}
            {list && list.id !== FAVORITES && (
              <MenuItem
                onSelect={() => {
                  removeDoc('watchlist', list.id);
                  setDesk({ watchlistId: FAVORITES });
                  toast(`${list.data.name} deleted`, {
                    action: { label: 'Undo', run: () => restoreDoc(list) },
                  });
                }}
              >
                <Trash2 size={15} />
                Delete
              </MenuItem>
            )}
          </MenuBody>
        </Menu>
      </div>
      {id !== TOP && (
        <div className="relative px-3 pb-2">
          <Input
            className="h-7.5!"
            placeholder="Add an asset"
            aria-label="Add an asset to this list"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
              if (e.key === 'Enter' && found[0]) {
                if (!list?.data.bases.includes(found[0].base)) toggleInList(id, found[0].base);
                setQuery('');
              }
            }}
          />
          {query && (
            <ul className="absolute inset-x-3 top-full z-20 -mt-1 rounded-md bg-s1 p-1 shadow-float">
              {found.map((a) => {
                const on = list?.data.bases.includes(a.base);
                return (
                  <li key={a.base}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hoverable:hover:bg-s2"
                      onClick={() => {
                        toggleInList(id, a.base);
                        setQuery('');
                      }}
                    >
                      <AssetIcon base={a.base} src={a.imageUrl} size={18} />
                      <span className="font-semibold">{a.base}</span>
                      <span className="min-w-0 flex-1 truncate text-ink-3">{a.name}</span>
                      <span className="text-ink-2 text-xs">{on ? 'Remove' : 'Add'}</span>
                    </button>
                  </li>
                );
              })}
              {!found.length && (
                <li className="px-2 py-1.5 text-ink-2 text-sm">No asset matches “{query}”.</li>
              )}
            </ul>
          )}
        </div>
      )}
      <div className="grid grid-cols-[1fr_auto_4rem] gap-x-2 border-b px-3 pb-1 text-2xs text-ink-3">
        {head('list', 'Asset')}
        {head('price', 'Price', 'justify-end')}
        {head('change24h', '24 h', 'justify-end')}
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain" aria-label="Assets">
        {shown.map((r) => (
          <li key={r.base} className="group relative">
            <Link
              to={`/chart/${r.base}`}
              aria-current={r.base === active ? 'true' : undefined}
              className={clsx(
                'num grid h-8 grid-cols-[1fr_auto_4rem] items-center gap-x-2 px-3 text-sm coarse:h-11',
                r.base === active ? 'bg-s3' : 'hoverable:hover:bg-s2',
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <AssetIcon base={r.base} src={r.imageUrl} size={18} />
                <span className="truncate font-semibold">{r.base}</span>
              </span>
              <LivePrice base={r.base} fallback={r.price} />
              <LiveChange base={r.base} fallback={r.change24h} className="text-right font-medium" />
            </Link>
            {list && (
              <IconButton
                label={`Remove ${r.base}`}
                className="absolute! top-1 right-1 hidden size-6 bg-s3 hoverable:group-hover:inline-flex"
                onClick={() => {
                  toggleInList(list.id, r.base);
                  toast(`${r.base} removed from ${list.data.name}`, {
                    // Back where it was, not at the end.
                    action: { label: 'Undo', run: () => restoreDoc(list) },
                  });
                }}
              >
                <X size={13} />
              </IconButton>
            )}
          </li>
        ))}
        {rows && !shown.length && (
          <Empty
            title="This list is empty"
            className="py-8"
            action={
              <Button size="sm" onClick={() => setDesk({ watchlistId: TOP })}>
                Show most traded
              </Button>
            }
          >
            Add assets above, or use the star next to any asset.
          </Empty>
        )}
      </ul>
      {naming && (
        <NameDialog
          title={naming === 'new' ? 'New list' : 'Rename list'}
          initial={naming === 'rename' ? (list?.data.name ?? '') : ''}
          onClose={() => setNaming(null)}
          onSave={(name) => {
            if (naming === 'rename' && list) putDoc('watchlist', list.id, { ...list.data, name });
            else {
              const next = newId();
              putDoc('watchlist', next, { name, bases: [] });
              setDesk({ watchlistId: next });
            }
          }}
        />
      )}
    </div>
  );
}
