import { ALERT_CONDITIONS, ALERT_METRICS, type AlertRule } from './alerts.ts';
import type { PaperAccount } from './paper.ts';
import type { Transaction } from './portfolio.ts';
import { COLUMNS, type Screen } from './screener.ts';
import { isAssetName as asset } from './symbols.ts';

/**
 * Everything a person makes. Each item is one small document, so one mechanism stores, syncs, exports and
 * restores them all, in the browser and on the server.
 */
export interface DocData {
  watchlist: { name: string; bases: string[] };
  portfolio: { name: string; transactions: Transaction[] };
  alert: AlertRule;
  screen: Screen;
  /** Keyed by data mode: practice against simulated prices never mixes with practice against real ones. */
  paper: PaperAccount;
  /** Saved chart state, owned by the chart engine. */
  layout: { name: string; state: unknown };
  /** What has been drawn on an asset's chart. Drawings follow the asset, whichever exchange or layout shows it. */
  drawing: { base: string; document: unknown };
}
export type DocKind = keyof DocData;
export const DOC_KINDS: readonly DocKind[] = [
  'watchlist',
  'portfolio',
  'alert',
  'screen',
  'paper',
  'layout',
  'drawing',
];
export const isDocKind = (v: unknown): v is DocKind => DOC_KINDS.includes(v as DocKind);

/** Identifiers become object keys and parts of addresses, so they stay plain. Some are the name of an asset. */
export const isDocId = (v: unknown): v is string =>
  typeof v === 'string' && /^[\p{L}\p{N}$][\p{L}\p{N}_$:.-]{0,63}$/u.test(v);

// ── Checks ─────────────────────────────────────────────────────────────

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const amount = (v: unknown, min = 0): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= 1e18;
const number = (v: unknown): v is number => amount(v, -1e18);
const optional = (v: unknown, check: (v: unknown) => boolean) => v == null || check(v);
const oneOf = (v: unknown, options: readonly string[]) => typeof v === 'string' && options.includes(v);
const list = (v: unknown, max: number, check: (v: unknown) => boolean): v is unknown[] =>
  Array.isArray(v) && v.length <= max && v.every(check);

const isTransaction = (v: unknown): boolean =>
  isObject(v) &&
  text(v.id, 64) &&
  asset(v.base) &&
  oneOf(v.type, ['buy', 'sell', 'transfer-in', 'transfer-out']) &&
  amount(v.quantity) &&
  amount(v.price) &&
  amount(v.fee) &&
  amount(v.time) &&
  optional(v.note, (n) => text(n, 200));

const isSide = (v: unknown) => oneOf(v, ['buy', 'sell']);
const level = (v: unknown) => v === null || amount(v);
const isPosition = (v: unknown): boolean =>
  isObject(v) &&
  asset(v.base) &&
  oneOf(v.side, ['long', 'short']) &&
  [v.quantity, v.entry, v.leverage, v.margin, v.liquidation, v.openedAt].every((x) => amount(x)) &&
  level(v.takeProfit) &&
  level(v.stopLoss);
const isOrder = (v: unknown): boolean =>
  isObject(v) &&
  text(v.id, 64) &&
  asset(v.base) &&
  isSide(v.side) &&
  oneOf(v.type, ['limit', 'stop']) &&
  [v.quantity, v.price, v.leverage, v.createdAt].every((x) => amount(x)) &&
  typeof v.reduceOnly === 'boolean' &&
  level(v.takeProfit) &&
  level(v.stopLoss);
const isFill = (v: unknown): boolean =>
  isObject(v) &&
  text(v.id, 64) &&
  asset(v.base) &&
  isSide(v.side) &&
  [v.quantity, v.price, v.fee, v.time].every((x) => amount(x)) &&
  number(v.realized) &&
  text(v.reason, 20);

export const isWebhookUrl = (v: unknown): v is string => {
  if (!text(v, 500)) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
};

const CHECKS: { [K in DocKind]: (v: Raw) => boolean } = {
  watchlist: (v) => text(v.name, 60) && list(v.bases, 1_000, asset),
  portfolio: (v) => text(v.name, 60) && list(v.transactions, 20_000, isTransaction),
  alert: (v) =>
    text(v.id, 64) &&
    asset(v.base) &&
    typeof v.metric === 'string' &&
    Object.hasOwn(ALERT_METRICS, v.metric) &&
    typeof v.condition === 'string' &&
    Object.hasOwn(ALERT_CONDITIONS, v.condition) &&
    number(v.value) &&
    oneOf(v.repeat, ['once', 'every']) &&
    amount(v.cooldownMs) &&
    typeof v.enabled === 'boolean' &&
    optional(v.note, (n) => text(n, 200)) &&
    optional(v.webhookUrl, isWebhookUrl) &&
    amount(v.createdAt) &&
    amount(v.updatedAt) &&
    (v.expiresAt === null || amount(v.expiresAt)),
  screen: (v) =>
    text(v.id, 64) &&
    text(v.name, 60) &&
    list(
      v.filters,
      50,
      (f) =>
        isObject(f) &&
        typeof f.field === 'string' &&
        Object.hasOwn(COLUMNS, f.field) &&
        oneOf(f.op, ['gt', 'lt']) &&
        number(f.value),
    ) &&
    optional(v.sector, (s) => text(s, 60)) &&
    optional(v.preset, (s) => text(s, 60)) &&
    optional(
      v.sort,
      (s) =>
        isObject(s) &&
        typeof s.field === 'string' &&
        Object.hasOwn(COLUMNS, s.field) &&
        oneOf(s.dir, ['asc', 'desc']),
    ),
  paper: (v) =>
    amount(v.startingBalance) &&
    number(v.balance) &&
    amount(v.seq) &&
    list(v.positions, 1_000, isPosition) &&
    list(v.orders, 1_000, isOrder) &&
    list(v.fills, 1_000, isFill),
  layout: (v) => text(v.name, 60) && isObject(v.state),
  drawing: (v) => asset(v.base) && (isObject(v.document) || Array.isArray(v.document)),
};

/** Whether data from outside, such as a file or a request, is a well-formed document of this kind. */
export const isDocument = <K extends DocKind>(kind: K, data: unknown): data is DocData[K] =>
  isObject(data) && CHECKS[kind](data);
