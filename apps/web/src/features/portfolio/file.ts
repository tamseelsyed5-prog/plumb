import { isAssetName, type Transaction } from '@plumb/core';
import { parseCsv, toCsv } from '../../lib/csv.ts';

export const TYPE_NAMES: Record<Transaction['type'], string> = {
  buy: 'Buy',
  sell: 'Sell',
  'transfer-in': 'Move in',
  'transfer-out': 'Move out',
};
export const isIncoming = (t: Transaction['type']): boolean => t === 'buy' || t === 'transfer-in';

const COLUMNS = ['date', 'type', 'asset', 'quantity', 'price', 'fee', 'note'] as const;
type ColumnName = (typeof COLUMNS)[number];

/** Names other tools use for the same columns. Compared in lower case, without anything in brackets. */
const ALIASES: Record<ColumnName, readonly string[]> = {
  date: [
    'date',
    'time',
    'timestamp',
    'datetime',
    'date & time',
    'date and time',
    'executed at',
    'created at',
  ],
  type: ['type', 'side', 'action', 'transaction type', 'operation', 'direction'],
  asset: ['asset', 'coin', 'symbol', 'currency', 'base', 'token', 'ticker', 'pair', 'market', 'product'],
  quantity: ['quantity', 'amount', 'qty', 'size', 'units', 'filled', 'executed'],
  price: ['price', 'price per unit', 'price per coin', 'unit price', 'average price', 'rate', 'usd price'],
  fee: ['fee', 'fees', 'commission', 'trading fee'],
  note: ['note', 'notes', 'comment', 'comments', 'description', 'memo'],
};
const TYPES: readonly [RegExp, Transaction['type']][] = [
  [/^(buy|bought|purchase|b)$/, 'buy'],
  [/^(sell|sold|sale|s)$/, 'sell'],
  [/^(move in|deposit|receive|received|transfer[ -]?in|in|airdrop|reward|staking|income)$/, 'transfer-in'],
  [/^(move out|withdraw|withdrawal|send|sent|transfer[ -]?out|out)$/, 'transfer-out'],
];

const amount = (s: string | undefined): number | null => {
  const clean = (s ?? '').replaceAll(/[\s$,]|usd[tc]?$/gi, '');
  const v = Number(clean);
  return clean && Number.isFinite(v) ? v : null;
};

function moment(s: string): number | null {
  if (/^\d{10}(\.\d+)?$/.test(s)) return Number(s) * 1000;
  if (/^\d{13}$/.test(s)) return Number(s);
  // "2026-01-31 14:05:00 UTC" is common, but only the form with a T is understood everywhere.
  const iso =
    /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*(Z|UTC|[+-]\d{2}:?\d{2})?$/i.exec(s);
  const zone = iso?.[3]?.toUpperCase() === 'UTC' ? 'Z' : (iso?.[3] ?? '');
  const t = Date.parse(iso ? `${iso[1]}T${iso[2]!.replace(/^\d:/, '0$&')}${zone}` : s);
  return Number.isFinite(t) ? t : null;
}

export interface Reading {
  transactions: Transaction[];
  /** One sentence for every row that could not be used. */
  problems: string[];
}

/** Turns a CSV file from this app, an exchange or another tracker into transactions. */
export function readTransactions(text: string, newId: () => string, now = Date.now()): Reading {
  const [head, ...rows] = parseCsv(text);
  if (!head) return { transactions: [], problems: ['The file is empty.'] };
  const names = head.map((h) =>
    h
      .toLowerCase()
      .replaceAll(/\(.*?\)|\[.*?\]/g, '')
      .trim(),
  );
  const at = Object.fromEntries(
    COLUMNS.map((c) => [c, names.findIndex((n) => ALIASES[c].includes(n))]),
  ) as Record<ColumnName, number>;
  const missing = (['date', 'asset', 'quantity', 'price'] as const).filter((c) => at[c] < 0);
  if (missing.length)
    return {
      transactions: [],
      problems: [
        `The first row must name the columns. Missing: ${missing.join(', ')}. This works: ${COLUMNS.join(', ')}.`,
      ],
    };
  const transactions: Transaction[] = [];
  const problems: string[] = [];
  for (const [i, row] of rows.entries()) {
    const cell = (c: ColumnName) => row[at[c]] ?? '';
    const refuse = (why: string) => problems.push(`Row ${i + 2}: ${why}.`);
    const time = moment(cell('date'));
    // Pairs such as BTC/USDT, BTC-USD or BTC_USDT name the asset first. A few assets have an underscore themselves.
    const base = cell('asset')
      .split(/[/\-\s]|_(?=(?:USD\w?|EUR|GBP|BTC|ETH|BNB)$)/i)[0]!
      .toUpperCase();
    const quantity = amount(cell('quantity'));
    const word = cell('type').toLowerCase();
    const type = word ? TYPES.find(([re]) => re.test(word))?.[1] : (quantity ?? 0) < 0 ? 'sell' : 'buy';
    const price = amount(cell('price'));
    if (time === null) refuse(`“${cell('date')}” is not a date`);
    else if (time > now) refuse('the date is in the future');
    else if (!isAssetName(base)) refuse('there is no asset');
    else if (!quantity) refuse('there is no quantity');
    else if (!type) refuse(`“${cell('type')}” is not buy, sell, move in or move out`);
    else if (price === null || price < 0) refuse('there is no price');
    else
      transactions.push({
        id: newId(),
        base,
        type,
        quantity: Math.abs(quantity),
        price,
        fee: Math.abs(amount(cell('fee')) ?? 0),
        time,
        ...(cell('note') && { note: cell('note').slice(0, 200) }),
      });
  }
  if (!rows.length) problems.push('There are no rows under the column names.');
  return { transactions, problems };
}

/** Leaves out trades that are already there, for when a newer export repeats an older one. */
export function withoutDuplicates(
  existing: readonly Transaction[],
  incoming: readonly Transaction[],
): Transaction[] {
  const key = (t: Transaction) => [Math.floor(t.time / 1000), t.base, t.type, t.quantity, t.price].join('|');
  const seen = new Set(existing.map(key));
  return incoming.filter((t) => !seen.has(key(t)));
}

export const writeTransactions = (txs: readonly Transaction[]): string =>
  toCsv(
    COLUMNS,
    [...txs]
      .sort((a, b) => a.time - b.time)
      .map((t) => [
        new Date(t.time).toISOString(),
        TYPE_NAMES[t.type],
        t.base,
        t.quantity,
        t.price,
        t.fee,
        t.note ?? '',
      ]),
  );
