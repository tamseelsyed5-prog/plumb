import {
  DAY,
  formatMoney,
  formatPercent,
  formatPrice,
  formatQuantity,
  formatUsd,
  type Holding,
  type PortfolioSummary,
  performance,
  summarize,
  type Transaction,
} from '@plumb/core';
import { ChevronDown, Download, Ellipsis, FileUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { BarList } from '../../charts/bars.tsx';
import { ChartFrame } from '../../charts/frame.tsx';
import { type Series, TimeChart, timeTable } from '../../charts/time-chart.tsx';
import { DEMO } from '../../config.ts';
import { downloadText } from '../../lib/csv.ts';
import { useDesktop } from '../../lib/hooks.ts';
import { putDoc, removeDoc, restoreDoc } from '../../lib/library.ts';
import { mainMarket, useManyBars, useMarketIndex, useUniverse } from '../../lib/market.ts';
import {
  addExample,
  choosePortfolio,
  createPortfolio,
  deleteTransaction,
  type PortfolioDoc,
  usePortfolio,
  useQuote,
} from '../../lib/portfolio.ts';
import { useTickBeat } from '../../lib/ticks.ts';
import { formatTime, useUtc } from '../../lib/time.ts';
import { toast } from '../../lib/toast.ts';
import { AssetIcon } from '../../ui/asset.tsx';
import { Button, IconButton } from '../../ui/button.tsx';
import { Segmented } from '../../ui/controls.tsx';
import { type Col, Entries } from '../../ui/entries.tsx';
import { Empty, Skeleton } from '../../ui/feedback.tsx';
import { LiveChange, LivePrice, Signed, Stat } from '../../ui/figure.tsx';
import { hasRoom } from '../../ui/gate.tsx';
import { NameDialog } from '../../ui/name-dialog.tsx';
import { Menu, MenuBody, MenuItem, MenuLine, MenuRadio, MenuTrigger } from '../../ui/overlay.tsx';
import { Section } from '../../ui/page.tsx';
import { AlertDialog } from '../alerts/dialog.tsx';
import { isIncoming, TYPE_NAMES, writeTransactions } from './file.ts';
import { PortfolioPage } from './frame.tsx';
import { ImportDialog } from './import.tsx';
import { type Editing, TransactionDialog } from './transaction.tsx';

const money = (v: number | null | undefined) => formatMoney(v, { sign: true });

export default function Portfolio() {
  const { docs, doc } = usePortfolio();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [importing, setImporting] = useState(false);
  const transactions = doc?.data.transactions;
  const quote = useQuote();
  const beat = useTickBeat(1_000);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `beat` says that prices have changed.
  const summary = useMemo(
    () => (transactions?.length ? summarize(transactions, quote) : null),
    [transactions, quote, beat],
  );
  const add = (e: Editing = {}) => setEditing(e);
  return (
    <PortfolioPage
      title={summary ? `${formatUsd(summary.value)} portfolio` : 'Portfolio'}
      heading={summary ? <Headline summary={summary} /> : 'Keep track of what you own'}
      lead={
        summary ? (
          <Lead summary={summary} />
        ) : (
          'Add what you bought and sold, and see what it is worth, what it cost and how it has done. It is stored on this device.'
        )
      }
      actions={
        <>
          {docs.length > 0 && <Which docs={docs} doc={doc!} onImport={() => setImporting(true)} />}
          {summary && (
            <Button variant="primary" onClick={() => add()}>
              <Plus size={15} />
              Transaction
            </Button>
          )}
        </>
      }
    >
      {summary && transactions && doc ? (
        <>
          <Totals summary={summary} />
          <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_21rem]">
            <Performance transactions={transactions} now={summary.value} />
            <Shares summary={summary} />
          </div>
          <Section>
            <Holdings summary={summary} onAdd={add} />
          </Section>
          <Section>
            <Transactions doc={doc} onEdit={add} onAdd={() => add()} />
          </Section>
        </>
      ) : (
        <Start onAdd={() => add()} onImport={() => setImporting(true)} />
      )}
      <TransactionDialog editing={editing} onClose={() => setEditing(null)} doc={doc} />
      <ImportDialog open={importing} onClose={() => setImporting(false)} doc={doc} />
    </PortfolioPage>
  );
}

function Headline({ summary: s }: { summary: PortfolioSummary }) {
  if (!s.holdings.length) return 'You hold nothing right now';
  if (Math.abs(s.change24hPct) < 0.0005) return 'Your portfolio is flat today';
  const up = s.change24h > 0;
  return (
    <>
      Your portfolio is {up ? 'up' : 'down'}{' '}
      <span className={up ? 'text-up' : 'text-down'}>{formatUsd(Math.abs(s.change24h))}</span> today
    </>
  );
}

function Lead({ summary: s }: { summary: PortfolioSummary }) {
  const profit = s.unrealized + s.realized;
  return (
    <>
      It is worth {formatMoney(s.value)}. Since you started you have {profit >= 0 ? 'made' : 'lost'}{' '}
      <Signed value={profit} format={(v) => formatMoney(Math.abs(v ?? 0))} />
      {s.realized !== 0 && s.holdings.length > 0 && ', counting what you have sold'}.
    </>
  );
}

function Totals({ summary: s }: { summary: PortfolioSummary }) {
  return (
    <>
      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-y py-3 sm:grid-cols-5">
        <Stat label="Worth" value={formatMoney(s.value)} />
        <Stat
          label="Today"
          value={<Signed value={s.change24h} format={money} />}
          note={<Signed value={s.change24hPct} />}
        />
        <Stat
          label="Open profit"
          value={<Signed value={s.unrealized} format={money} />}
          note={s.costBasis > 0 && <Signed value={s.unrealized / s.costBasis} />}
        />
        <Stat
          label="Closed profit"
          value={<Signed value={s.realized} format={money} />}
          note="From what you sold"
        />
        <Stat label="Paid for what you hold" value={formatMoney(s.costBasis)} note="With fees" />
      </dl>
      {s.unpriced.length > 0 && (
        <p className="mt-2 text-ink-2 text-sm">
          There is no price for {s.unpriced.join(', ')}, so {s.unpriced.length === 1 ? 'it is' : 'they are'}{' '}
          left out of these totals.
        </p>
      )}
    </>
  );
}

// ── Choosing and managing portfolios ───────────────────────────────────

function Which({ docs, doc, onImport }: { docs: PortfolioDoc[]; doc: PortfolioDoc; onImport(): void }) {
  const [naming, setNaming] = useState<'new' | 'rename' | null>(null);
  const navigate = useNavigate();
  const remove = () => {
    removeDoc('portfolio', doc.id);
    toast(`${doc.data.name} deleted`, {
      action: {
        label: 'Undo',
        run: () => {
          restoreDoc(doc);
          choosePortfolio(doc.id);
        },
      },
    });
  };
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button>
            <span className="max-w-40 truncate">{doc.data.name}</span>
            <ChevronDown size={14} className="text-ink-3" />
          </Button>
        </MenuTrigger>
        <MenuBody className="w-60">
          {docs.length > 1 && (
            <>
              <MenuRadio
                value={doc.id}
                onChange={choosePortfolio}
                options={docs.map((d) => ({ value: d.id, label: d.data.name }))}
              />
              <MenuLine />
            </>
          )}
          <MenuItem onSelect={() => hasRoom('portfolios', docs.length, navigate) && setNaming('new')}>
            New portfolio
          </MenuItem>
          <MenuItem onSelect={() => setNaming('rename')}>Rename</MenuItem>
          <MenuItem onSelect={onImport}>Import transactions</MenuItem>
          {!DEMO && doc.data.transactions.length > 0 && (
            <MenuItem
              onSelect={() => downloadText(`${doc.data.name}.csv`, writeTransactions(doc.data.transactions))}
            >
              <Download size={14} />
              Save as CSV
            </MenuItem>
          )}
          <MenuLine />
          <MenuItem className="text-down" onSelect={remove}>
            Delete {doc.data.name}
          </MenuItem>
        </MenuBody>
      </Menu>
      {naming && (
        <NameDialog
          title={naming === 'new' ? 'New portfolio' : 'Rename portfolio'}
          initial={naming === 'rename' ? doc.data.name : ''}
          onClose={() => setNaming(null)}
          onSave={(name) => {
            if (naming === 'new') createPortfolio(name);
            else putDoc('portfolio', doc.id, { ...doc.data, name });
          }}
        />
      )}
    </>
  );
}

/** What someone sees before there is anything to show. */
function Start({ onAdd, onImport }: { onAdd(): void; onImport(): void }) {
  const [busy, setBusy] = useState(false);
  const index = useMarketIndex();
  const example = async () => {
    setBusy(true);
    try {
      await addExample((base) => mainMarket(index, base)?.key);
    } catch (e) {
      toast('Could not make an example', {
        tone: 'error',
        detail: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-8 grid max-w-3xl border-y sm:grid-cols-3 sm:divide-x max-sm:divide-y">
      {[
        {
          title: 'Type it in',
          text: 'One purchase is enough to start. The price on that day is filled in for you.',
          button: (
            <Button variant="primary" onClick={onAdd}>
              <Plus size={15} />
              Add a transaction
            </Button>
          ),
        },
        {
          title: 'Bring a file',
          text: 'CSV files from exchanges and other trackers usually work as they are.',
          button: (
            <Button onClick={onImport}>
              <FileUp size={15} />
              Import a file
            </Button>
          ),
        },
        {
          title: 'Look around first',
          text: 'Made-up purchases at real past prices. Delete it when you are done.',
          button: (
            <Button busy={busy} disabled={!index} onClick={() => void example()}>
              Open an example
            </Button>
          ),
        },
      ].map((o) => (
        <section key={o.title} className="flex flex-col items-start py-5 sm:px-5 sm:first:pl-0 sm:last:pr-0">
          <h2 className="text-base">{o.title}</h2>
          <p className="mt-1 mb-4 flex-1 text-ink-2 text-sm">{o.text}</p>
          {o.button}
        </section>
      ))}
    </div>
  );
}

// ── Performance ────────────────────────────────────────────────────────

type Span = '30' | '90' | '365' | 'all';
const SPANS: { value: Span; label: string; title: string }[] = [
  { value: '30', label: '30D', title: '30 days' },
  { value: '90', label: '90D', title: '90 days' },
  { value: '365', label: '1Y', title: 'One year' },
  { value: 'all', label: 'All', title: 'Since the first transaction' },
];
const MAX_DAYS = 1_400;

function Performance({ transactions, now }: { transactions: readonly Transaction[]; now: number }) {
  const [span, setSpan] = useState<Span>('all');
  const wide = useDesktop();
  const index = useMarketIndex();
  const first = useMemo(() => Math.min(...transactions.map((t) => t.time)), [transactions]);
  const keys = useMemo(() => {
    const out = new Map<string, string>();
    for (const { base } of transactions) {
      const market = mainMarket(index, base);
      // An exchange has yet to answer.
      if (market === undefined) return null;
      if (market) out.set(base, market.key);
    }
    return out;
  }, [transactions, index]);
  const days = Math.min(MAX_DAYS, Math.ceil((Date.now() - first) / DAY) + 2);
  const bars = useManyBars([...(keys?.values() ?? [])], '1d', days);
  const points = useMemo(() => {
    if (!keys || bars.pending) return null;
    const byBase = new Map([...keys].map(([base, key]) => [base, bars.data.get(key) ?? []]));
    return performance(transactions, byBase, first, Date.now());
  }, [transactions, keys, bars, first]);
  const series = useMemo((): Series[] => {
    const shown = (span === 'all' ? points : points?.slice(-Number(span) - 1)) ?? [];
    const last = shown.at(-1);
    // Today ends at the live value, so the chart agrees with the totals above it.
    const worth = shown.map((p) => ({ time: p.time, value: p === last ? now : p.value }));
    return [
      { id: 'worth', label: 'Worth', color: 'var(--ink)', points: worth },
      {
        id: 'paid',
        label: 'Money put in',
        color: 'var(--depth-3)',
        step: true,
        points: shown.map((p) => ({ time: p.time, value: p.invested })),
      },
    ];
  }, [points, span, now]);
  return (
    <ChartFrame
      title="Worth over time"
      hint="Priced at each day's close. Money put in counts purchases and moves in, less sales and moves out, so the gap between the lines is your profit."
      legend={series.map((s) => ({ label: s.label, color: s.color, shape: 'line' }))}
      controls={<Segmented label="Period" value={span} onChange={setSpan} options={SPANS} />}
      table={timeTable(series, (v) => formatMoney(v))}
    >
      {!points ? (
        <Skeleton className="h-72 w-full" />
      ) : series[0]!.points.length < 2 ? (
        <p className="py-20 text-center text-ink-2 text-sm">The first point appears after a day.</p>
      ) : (
        <TimeChart
          series={series}
          height={wide ? 290 : 230}
          format={(v) => formatMoney(v)}
          axisFormat={formatUsd}
          label="Portfolio value and money put in"
        />
      )}
      {bars.failed > 0 && (
        <p className="mt-2 text-ink-3 text-xs">
          Past prices of {bars.failed} {bars.failed === 1 ? 'asset' : 'assets'} could not be loaded. The chart
          uses what you paid for {bars.failed === 1 ? 'it' : 'them'}.
        </p>
      )}
    </ChartFrame>
  );
}

function Shares({ summary }: { summary: PortfolioSummary }) {
  const top = summary.holdings.filter((h) => h.weight > 0).slice(0, 8);
  const rest = 1 - top.reduce((s, h) => s + h.weight, 0);
  const universe = useUniverse().data?.data;
  if (!top.length) return null;
  return (
    <section aria-label="Share of each asset" className="min-w-0">
      <h2 className="mb-2 flex min-h-8 items-center text-base">Share of each asset</h2>
      <BarList
        label="Share of each asset"
        items={[
          ...top.map((h) => ({
            id: h.base,
            label: (
              <span className="flex items-center gap-2">
                <AssetIcon base={h.base} src={universe?.find((a) => a.base === h.base)?.imageUrl} size={18} />
                <span className="truncate">{h.base}</span>
              </span>
            ),
            value: h.weight,
            text: formatPercent(h.weight, { sign: false, digits: 1 }),
            to: `/asset/${h.base}`,
          })),
          ...(rest > 0.0005
            ? [
                {
                  id: 'rest',
                  label: 'Others',
                  value: rest,
                  text: formatPercent(rest, { sign: false, digits: 1 }),
                  color: 'var(--line-strong)',
                },
              ]
            : []),
        ]}
      />
      {top[0]!.weight > 0.5 && summary.holdings.length > 1 && (
        <p className="mt-3 text-ink-2 text-sm">
          More than half of it is {top[0]!.base}, so it will move mostly with {top[0]!.base}.
        </p>
      )}
    </section>
  );
}

// ── Holdings ───────────────────────────────────────────────────────────

function Holdings({ summary, onAdd }: { summary: PortfolioSummary; onAdd(e: Editing): void }) {
  const [alerting, setAlerting] = useState<string | null>(null);
  const universe = useUniverse().data?.data;
  const navigate = useNavigate();
  if (!summary.holdings.length)
    return (
      <Empty title="Nothing held" className="py-8">
        Everything you bought has been sold or moved out.
      </Empty>
    );
  const more = (h: Holding) => (
    <Menu>
      <MenuTrigger asChild>
        <IconButton label={`More for ${h.base}`}>
          <Ellipsis size={16} />
        </IconButton>
      </MenuTrigger>
      <MenuBody>
        <MenuItem onSelect={() => onAdd({ base: h.base })}>Add a transaction</MenuItem>
        <MenuItem onSelect={() => navigate(`/chart/${h.base}`)}>Open the chart</MenuItem>
        <MenuItem onSelect={() => setAlerting(h.base)}>Set an alert</MenuItem>
      </MenuBody>
    </Menu>
  );
  const columns: Col<Holding>[] = [
    { head: 'Price', cell: (h) => <LivePrice base={h.base} fallback={h.price ?? undefined} /> },
    { head: '24 hours', cell: (h) => <LiveChange base={h.base} /> },
    { head: 'Held', cell: (h) => formatQuantity(h.quantity) },
    { head: 'Average cost', cell: (h) => formatPrice(h.averageCost) },
    { head: 'Worth', cell: (h) => <span className="font-medium">{formatMoney(h.value)}</span> },
    { head: 'Open profit', cell: (h) => <Signed value={h.unrealized} format={money} /> },
    { head: 'Change', cell: (h) => <Signed value={h.unrealizedPct} /> },
  ];
  return (
    <section aria-label="Holdings">
      <h2 className="mb-2 text-base">What you hold</h2>
      <Entries
        label="Holdings"
        first="Asset"
        rows={summary.holdings}
        rowKey={(h) => h.base}
        columns={columns}
        title={(h) => {
          const a = universe?.find((x) => x.base === h.base);
          return (
            <Link to={`/asset/${h.base}`} className="flex min-w-0 items-center gap-2.5">
              <AssetIcon base={h.base} src={a?.imageUrl} />
              <span className="font-semibold">{h.base}</span>
              <span className="truncate text-ink-3 text-sm">{a?.name}</span>
            </Link>
          );
        }}
        compact={(h) => (
          <div className="flex items-center gap-3">
            <Link to={`/asset/${h.base}`} className="flex min-w-0 flex-1 items-center gap-3">
              <AssetIcon base={h.base} src={universe?.find((x) => x.base === h.base)?.imageUrl} size={30} />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-base">{h.base}</span>
                <span className="block truncate text-ink-2">
                  {formatQuantity(h.quantity)} at <LivePrice base={h.base} fallback={h.price ?? undefined} />
                </span>
              </span>
              <span className="text-right">
                <span className="block font-medium text-base">{formatMoney(h.value)}</span>
                <span className="block">
                  <Signed value={h.unrealized} format={money} /> <Signed value={h.unrealizedPct} />
                </span>
              </span>
            </Link>
            {more(h)}
          </div>
        )}
        action={more}
      />
      <AlertDialog
        open={alerting !== null}
        onOpenChange={(o) => !o && setAlerting(null)}
        base={alerting ?? undefined}
      />
    </section>
  );
}

// ── Transactions ───────────────────────────────────────────────────────

const PAGE = 25;

function Transactions({
  doc,
  onEdit,
  onAdd,
}: {
  doc: PortfolioDoc;
  onEdit(e: Editing): void;
  onAdd(): void;
}) {
  const [shown, setShown] = useState(PAGE);
  useUtc();
  const list = useMemo(() => [...doc.data.transactions].sort((a, b) => b.time - a.time), [doc]);
  const total = (t: Transaction) => t.quantity * t.price + (isIncoming(t.type) ? t.fee : -t.fee);
  const columns: Col<Transaction>[] = [
    { head: 'Date', cell: (t) => formatTime(t.time, 'date'), left: true },
    { head: 'Quantity', cell: (t) => formatQuantity(t.quantity) },
    { head: 'Price', cell: (t) => formatPrice(t.price) },
    { head: 'Fee', cell: (t) => (t.fee ? formatMoney(t.fee) : '–') },
    { head: 'Total', cell: (t) => formatMoney(total(t)) },
  ];
  if (list.some((t) => t.note))
    columns.push({
      head: 'Note',
      left: true,
      cell: (t) => (
        <span className="block max-w-48 truncate text-ink-2" title={t.note}>
          {t.note}
        </span>
      ),
    });
  return (
    <section aria-label="Transactions">
      <header className="mb-2 flex min-h-8 items-center justify-between gap-3">
        <h2 className="text-base">
          Transactions <span className="num font-normal text-ink-3">{list.length}</span>
        </h2>
        <Button size="sm" onClick={onAdd}>
          <Plus size={14} />
          Add
        </Button>
      </header>
      <Entries
        label="Transactions"
        first="Asset"
        rows={list.slice(0, shown)}
        rowKey={(t) => t.id}
        columns={columns}
        title={(t) => (
          <span className="whitespace-nowrap">
            <span className="font-semibold">{t.base}</span>{' '}
            <span className="text-ink-2">{TYPE_NAMES[t.type]}</span>
          </span>
        )}
        compact={(t) => (
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 text-left"
            onClick={() => onEdit({ transaction: t })}
          >
            <span className="sr-only">Edit</span>
            <span className="min-w-0">
              <span className="block text-base">
                {TYPE_NAMES[t.type]}{' '}
                <span className="font-semibold">
                  {formatQuantity(t.quantity)} {t.base}
                </span>
              </span>
              <span className="block truncate text-ink-2">
                {[formatTime(t.time, 'date'), t.note].filter(Boolean).join(', ')}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-base">{formatMoney(total(t))}</span>
              <span className="block text-ink-2">at {formatPrice(t.price)}</span>
            </span>
          </button>
        )}
        action={(t) => (
          <span className="flex justify-end">
            <IconButton label="Edit" onClick={() => onEdit({ transaction: t })}>
              <Pencil size={14} />
            </IconButton>
            <IconButton label="Delete" onClick={() => deleteTransaction(doc, t.id)}>
              <Trash2 size={14} />
            </IconButton>
          </span>
        )}
      />
      {list.length > shown && (
        <Button className="mt-4" onClick={() => setShown((n) => n + 4 * PAGE)}>
          Show {Math.min(4 * PAGE, list.length - shown)} more
        </Button>
      )}
    </section>
  );
}
