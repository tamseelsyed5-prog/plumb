import {
  BUILTIN_SCREENS,
  COLUMN_PRESETS,
  COLUMNS,
  type MarketRow,
  type NumericField,
  type ScreenFilter,
  summarizeSectors,
} from '@plumb/core';
import { Bookmark, Download, ListFilter, Plus, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { DEMO } from '../../config.ts';
import { downloadText, toCsv } from '../../lib/csv.ts';
import { newId, putDoc, removeDoc, restoreDoc, useDocs } from '../../lib/library.ts';
import { useFeature } from '../../lib/session.ts';
import { toast } from '../../lib/toast.ts';
import { Button, IconButton } from '../../ui/button.tsx';
import { Chip, Field, Input, Segmented, Select } from '../../ui/controls.tsx';
import { hasRoom } from '../../ui/gate.tsx';
import {
  Dialog,
  Menu,
  MenuBody,
  MenuItem,
  MenuLabel,
  MenuLine,
  MenuTrigger,
  Popover,
  PopoverBody,
  PopoverTrigger,
} from '../../ui/overlay.tsx';
import { formatField } from './cells.tsx';
import {
  type AssetGroup,
  DEFAULT_VIEW,
  type MarketView,
  matchScreen,
  parseFilterValue,
  screenOfView,
  viewOfScreen,
} from './state.ts';

const FILTERABLE = Object.values(COLUMNS);

export function FilterBar({
  view,
  onChange,
  all,
  shown,
}: {
  view: MarketView;
  onChange(v: MarketView): void;
  all: readonly MarketRow[];
  shown: readonly MarketRow[];
}) {
  const watchlists = useDocs('watchlist');
  const sectors = useMemo(() => summarizeSectors(all).filter((s) => s.count >= 3), [all]);
  const canExport = useFeature('export.csv') && !DEMO;
  const patch = (p: Partial<MarketView>) => onChange({ ...view, ...p });
  return (
    <div className="pb-3">
      <div className="scroll-hidden -mx-(--gutter) flex items-center gap-2 overflow-x-auto px-(--gutter)">
        <Select
          compact
          aria-label="List"
          value={view.list ?? ''}
          onChange={(e) => patch({ list: e.target.value || null })}
        >
          <option value="">All assets</option>
          {watchlists.map((w) => (
            <option key={w.id} value={w.id}>
              {w.data.name}
            </option>
          ))}
          {watchlists.length === 0 && <option value="favorites">Watchlist</option>}
        </Select>
        <Select
          compact
          aria-label="Asset type"
          value={view.group}
          onChange={(e) => patch({ group: e.target.value as AssetGroup, sector: null })}
        >
          <option value="crypto">Crypto</option>
          <option value="other">Stocks and commodities</option>
          <option value="all">Every type</option>
        </Select>
        <Select
          compact
          aria-label="Sector"
          className="max-w-44"
          value={view.sector ?? ''}
          onChange={(e) => patch({ sector: e.target.value || null })}
        >
          <option value="">All sectors</option>
          {sectors.map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
            </option>
          ))}
        </Select>
        <AddFilter onAdd={(f) => patch({ filters: [...view.filters, f] })} count={view.filters.length} />
        <Screens view={view} onChange={onChange} />
        <span className="ml-auto" />
        <Segmented
          className="max-lg:hidden"
          label="Columns"
          value={view.preset}
          onChange={(preset) => patch({ preset })}
          options={COLUMN_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
        />
        <Select
          compact
          aria-label="Columns"
          className="lg:hidden"
          value={view.preset}
          onChange={(e) => patch({ preset: e.target.value })}
        >
          {COLUMN_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </Select>
        {canExport && (
          <IconButton
            label="Download this table as CSV"
            className="max-lg:hidden"
            onClick={() => {
              const fields = Object.keys(COLUMNS) as NumericField[];
              downloadText(
                'markets.csv',
                toCsv(
                  ['Asset', 'Name', ...fields.map((f) => COLUMNS[f].title)],
                  shown.map((r) => [r.base, r.name, ...fields.map((f) => r[f])]),
                ),
              );
            }}
          >
            <Download size={16} />
          </IconButton>
        )}
      </div>
      {view.filters.length > 0 && (
        <ul className="mt-2.5 flex flex-wrap items-center gap-2" aria-label="Active filters">
          {view.filters.map((f, i) => (
            <li key={`${f.field}${f.op}${f.value}`}>
              <Chip
                className="h-7"
                onClick={() => patch({ filters: view.filters.filter((_, k) => k !== i) })}
              >
                {COLUMNS[f.field].title} {f.op === 'gt' ? 'above' : 'below'} {formatField(f.field, f.value)}
                <X size={13} aria-label="Remove" />
              </Chip>
            </li>
          ))}
          <li>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onChange({ ...DEFAULT_VIEW, preset: view.preset })}
            >
              Clear all
            </Button>
          </li>
        </ul>
      )}
    </div>
  );
}

function AddFilter({ onAdd, count }: { onAdd(f: ScreenFilter): void; count: number }) {
  const [open, setOpen] = useState(false);
  const [field, setField] = useState<NumericField>('change24h');
  const [op, setOp] = useState<'gt' | 'lt'>('gt');
  const [text, setText] = useState('');
  const value = parseFilterValue(field, text);
  const { format } = COLUMNS[field];
  const example =
    format === 'usd'
      ? '50M'
      : format === 'percent' || format === 'share'
        ? '5%'
        : format === 'funding'
          ? '0.01%'
          : '30';
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Chip>
          <ListFilter size={14} />
          Filter
          {count > 0 && <span className="num">{count}</span>}
        </Chip>
      </PopoverTrigger>
      <PopoverBody className="w-72">
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (value === null) return;
            onAdd({ field, op, value });
            setText('');
            setOpen(false);
          }}
        >
          <Field label="Figure" hint={COLUMNS[field].help}>
            {(p) => (
              <Select
                {...p}
                className="w-full"
                value={field}
                onChange={(e) => setField(e.target.value as NumericField)}
              >
                {FILTERABLE.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="flex items-end gap-2">
            <Segmented
              label="Comparison"
              value={op}
              onChange={setOp}
              options={[
                { value: 'gt', label: 'Above' },
                { value: 'lt', label: 'Below' },
              ]}
            />
            <Input
              aria-label="Value"
              placeholder={example}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-invalid={text !== '' && value === null ? true : undefined}
              autoComplete="off"
            />
          </div>
          <Button variant="primary" type="submit" disabled={value === null}>
            Add filter
          </Button>
        </form>
      </PopoverBody>
    </Popover>
  );
}

function Screens({ view, onChange }: { view: MarketView; onChange(v: MarketView): void }) {
  const saved = useDocs('screen');
  const navigate = useNavigate();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const current = matchScreen(
    view,
    saved.map((s) => s.data),
  );
  const plain = view.filters.length === 0 && !view.sector && view.sort.id === 'rank';
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Chip active={current !== undefined && !plain}>
            <Bookmark size={14} />
            {plain ? 'Screens' : (current?.name ?? 'Screens')}
          </Chip>
        </MenuTrigger>
        <MenuBody align="start" className="w-60">
          <MenuLabel>Ready made</MenuLabel>
          {BUILTIN_SCREENS.map((s) => (
            <MenuItem key={s.id} onSelect={() => onChange(viewOfScreen(s, view))}>
              {s.name}
            </MenuItem>
          ))}
          {saved.length > 0 && (
            <>
              <MenuLabel>Yours</MenuLabel>
              {saved.map((s) => (
                <div key={s.id} className="flex items-center">
                  <MenuItem className="flex-1" onSelect={() => onChange(viewOfScreen(s.data, view))}>
                    {s.data.name}
                  </MenuItem>
                  <MenuItem
                    aria-label={`Delete ${s.data.name}`}
                    className="w-auto!"
                    onSelect={() => {
                      removeDoc('screen', s.id);
                      toast(`Deleted ${s.data.name}`, {
                        action: { label: 'Undo', run: () => restoreDoc(s) },
                      });
                    }}
                  >
                    <Trash2 size={14} />
                  </MenuItem>
                </div>
              ))}
            </>
          )}
          <MenuLine />
          <MenuItem
            disabled={plain}
            onSelect={() => hasRoom('screens', saved.length, navigate) && setNaming(true)}
          >
            <Plus size={14} />
            Save this view
          </MenuItem>
        </MenuBody>
      </Menu>
      <Dialog
        open={naming}
        onOpenChange={setNaming}
        title="Save this view"
        description="Keeps the filters, sorting and columns."
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim();
            if (!n) return;
            const id = newId();
            putDoc('screen', id, screenOfView(view, id, n));
            toast(`Saved ${n}`);
            setNaming(false);
            setName('');
          }}
        >
          <Field label="Name">
            {(p) => (
              <Input
                {...p}
                value={name}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
                placeholder="Oversold large caps"
              />
            )}
          </Field>
          <Button type="submit" variant="primary" disabled={!name.trim()}>
            Save
          </Button>
        </form>
      </Dialog>
    </>
  );
}
