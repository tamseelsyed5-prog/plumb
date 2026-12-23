import {
  ALERT_METRICS,
  type AlertMemory,
  type AlertMetric,
  type AlertRule,
  comesFrom,
  type DataMode,
  describeAlert,
  evaluateAlert,
  formatMetric,
  LAST_HOUR,
  readLastHour,
  type Technicals,
} from '@plumb/core';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { api, feed } from './feed.ts';
import { whileLeader } from './leader.ts';
import { getDoc, listDocs, putDoc, useLibrary } from './library.ts';
import { derivatives } from './market.ts';
import { navigateTo } from './navigate.ts';
import { notify } from './notify.ts';
import { server } from './server.ts';
import { useSession } from './session.ts';
import { followTabs, jsonStorage } from './storage.ts';
import { ticks } from './ticks.ts';
import { toast } from './toast.ts';

export interface FiringRecord {
  id: string;
  ruleId: string;
  base: string;
  time: number;
  mode: DataMode;
  /** The whole event in one sentence. */
  text: string;
  note?: string;
  /** What the server got back from the alert's webhook. `ok`, or what went wrong. */
  webhook?: string | null;
}

const MAX_FIRINGS = 100;
/** What has fired, seen by this device or by the server. Newest first. */
export const useFirings = create<{ items: FiringRecord[]; seenAt: number; heardAt: number }>()(
  persist(
    () => ({
      items: [] as FiringRecord[],
      seenAt: 0,
      /** Time of the newest event the server has told this device about. */
      heardAt: 0,
    }),
    { name: 'plumb.firings', version: 1, storage: jsonStorage() },
  ),
);
followTabs(useFirings);
export function markFiringsSeen(): void {
  useFirings.setState({ seenAt: Date.now() });
}
export const useUnseenFirings = (): number =>
  useFirings((s) => s.items.filter((f) => f.time > s.seenAt).length);

/** This device and the server watch the same alerts, a moment apart. Both seeing one event is still one event. */
const SAME_EVENT_MS = 60_000;
const sameEvent = (a: FiringRecord, b: FiringRecord): boolean =>
  a.id === b.id || (a.ruleId === b.ruleId && Math.abs(a.time - b.time) < SAME_EVENT_MS);

export function mergeFirings(items: readonly FiringRecord[], more: readonly FiringRecord[]): FiringRecord[] {
  const merged = [...items];
  for (const f of more) {
    const i = merged.findIndex((x) => sameEvent(x, f));
    if (i < 0) merged.push(f);
    // Only the server knows how the webhook went.
    else if (f.webhook !== undefined) merged[i] = { ...merged[i]!, webhook: f.webhook };
  }
  return merged.sort((a, b) => b.time - a.time).slice(0, MAX_FIRINGS);
}

/** How far back a device that has never asked looks. */
const FIRST_LOOK_MS = 7 * 86_400_000;
/** Adds what the server saw while this device was not watching. */
export async function fetchFirings(): Promise<void> {
  if (!useSession.getState().user) return;
  const { heardAt } = useFirings.getState();
  // A little overlap: a webhook's result arrives after the event itself.
  const since = heardAt ? heardAt - SAME_EVENT_MS : Date.now() - FIRST_LOOK_MS;
  const answer = await server<{
    firings: {
      id: string;
      alertId: string;
      base: string;
      time: number;
      text: string;
      webhook: string | null;
    }[];
  }>('GET', `/alerts/firings?since=${since}`).catch(() => null);
  if (!answer?.firings.length) return;
  const more = answer.firings.map(
    ({ alertId, ...f }): FiringRecord => ({ ...f, ruleId: alertId, mode: 'live' }),
  );
  useFirings.setState((s) => ({
    // The person may have cleared the list. What they have already seen does not come back.
    items: mergeFirings(
      s.items,
      more.filter((f) => f.time > s.heardAt || s.items.some((x) => sameEvent(x, f))),
    ),
    heardAt: Math.max(s.heardAt, ...more.map((f) => f.time)),
  }));
}

const RECENT_MS = 60_000;
/** Every visible tab says what is new, whichever tab or server noticed it. */
function announce(items: readonly FiringRecord[], before: readonly FiringRecord[]): void {
  if (document.hidden || items === before) return;
  const known = new Set(before.map((f) => f.id));
  const { seenAt } = useFirings.getState();
  const fresh = items.filter((f) => !known.has(f.id) && f.time > seenAt);
  const [now, missed] = [
    fresh.filter((f) => Date.now() - f.time < RECENT_MS),
    fresh.filter((f) => Date.now() - f.time >= RECENT_MS),
  ];
  for (const f of now)
    toast(`${f.text}${f.mode === 'demo' ? ' (simulated)' : ''}`, { detail: f.note, duration: 12_000 });
  if (missed.length)
    toast(missed.length === 1 ? missed[0]!.text : `${missed.length} alerts fired while you were away`, {
      duration: 12_000,
      action: { label: 'Show', run: () => navigateTo('/alerts') },
    });
}

/** For figures that have to be asked for. The data layer keeps the slow ones for longer than this. */
export const POLL_MS = 30_000;
const liquidated = new Map<string, ReturnType<typeof readLastHour>>();
const technicals = new Map<string, Technicals>();
/** Assets whose technical readings were asked for, whether or not there were any. */
const askedFor = new Set<string>();

/** The current reading of a metric, or null when it is not known. */
export function readMetric(base: string, metric: AlertMetric): number | null {
  if (comesFrom(metric, 'tickers')) return ticks.get(base)?.[metric] ?? null;
  if (comesFrom(metric, 'derivatives')) return derivatives.get().byBase.get(base)?.[metric] ?? null;
  if (comesFrom(metric, 'technicals')) return technicals.get(base)?.[metric] ?? null;
  return liquidated.get(base)?.value ?? null;
}

/** True when others have a reading and this asset does not. An alert on it would never fire. */
export function hasNoReading(base: string, metric: AlertMetric): boolean {
  if (readMetric(base, metric) !== null) return false;
  if (comesFrom(metric, 'tickers')) return ticks.size > 0;
  if (comesFrom(metric, 'derivatives')) return derivatives.get().rows.length > 0;
  return comesFrom(metric, 'technicals') && askedFor.has(base);
}

/** Reads a figure that does not arrive on its own. */
export async function refreshMetric(base: string, metric: AlertMetric): Promise<void> {
  if (comesFrom(metric, 'liquidations')) {
    const r = await api.liquidationHistory({ base, ...LAST_HOUR }).catch(() => null);
    if (r) liquidated.set(base, readLastHour(r.data));
  } else if (comesFrom(metric, 'technicals')) {
    const all = (await api.technicals().catch(() => null))?.data ?? {};
    for (const [of, t] of Object.entries(all)) technicals.set(of, t);
    // One answer holds what is traded most.
    if (!all[base]) {
      const own = await api.assetTechnicals({ base }).catch(() => null);
      if (own) technicals.set(base, own.data);
    }
    askedFor.add(base);
  }
}

/** Reads what these alerts watch, each figure once. */
export async function refreshFor(rules: readonly Pick<AlertRule, 'base' | 'metric'>[]): Promise<void> {
  const each = new Map(
    // The technical readings of an asset come together.
    rules.map((r) => [`${r.base}:${comesFrom(r.metric, 'technicals') ? 'technicals' : r.metric}`, r]),
  );
  for (const r of each.values()) await refreshMetric(r.base, r.metric);
}

const memories = new Map<string, { of: number; memory: AlertMemory }>();

function evaluate(rule: AlertRule): void {
  const mode = feed.mode.mode;
  const value = readMetric(rule.base, rule.metric);
  if (!mode || value === null) return;
  const known = memories.get(rule.id);
  // An edited rule starts from scratch: its old reading belonged to another level.
  const before = known?.of === rule.updatedAt ? known.memory : { lastValue: null, lastFiredAt: null };
  const atLeast = comesFrom(rule.metric, 'liquidations') && liquidated.get(rule.base)?.atLeast;
  const { memory, firing } = evaluateAlert(rule, before, value, Date.now(), atLeast);
  memories.set(rule.id, { of: rule.updatedAt, memory });
  if (!firing) return;
  if (rule.repeat === 'once') setAlertEnabled(rule.id, false);
  const what = describeAlert(rule);
  const now = `Now ${formatMetric(rule.metric, value)}`;
  const { items } = useFirings.getState();
  const merged = mergeFirings(items, [
    {
      id: `${rule.id}-${firing.time}`,
      ruleId: rule.id,
      base: rule.base,
      time: firing.time,
      mode,
      text: `${what}. ${now}`,
      note: rule.note || undefined,
    },
  ]);
  // The server was first.
  if (merged.length === items.length && merged.every((f, i) => f.id === items[i]!.id)) return;
  useFirings.setState({ items: merged });
  const title = `${what}${mode === 'demo' ? ' (simulated)' : ''}`;
  notify(title, `${now}${rule.note ? `. ${rule.note}` : ''}`, `/chart/${rule.base}`);
}

/** Watches every enabled alert against the data on screen. Runs in one tab, for as long as the app is open. */
export function startAlerts(): void {
  useFirings.subscribe((s, prev) => announce(s.items, prev.items));
  useSession.subscribe((s, prev) => {
    if (s.user && s.server === 'ok' && (s.user.id !== prev.user?.id || prev.server !== 'ok'))
      void fetchFirings();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void fetchFirings();
  });
  whileLeader('plumb-alerts', () => {
    let stops: (() => void)[] = [];
    const arrange = () => {
      for (const s of stops) s();
      stops = [];
      const rules = listDocs('alert')
        .map((d) => d.data)
        .filter((r) => r.enabled);
      const asked: AlertRule[] = [];
      const derived: AlertRule[] = [];
      for (const r of rules) {
        if (comesFrom(r.metric, 'tickers')) stops.push(ticks.watch(r.base, () => evaluate(r)));
        else (comesFrom(r.metric, 'derivatives') ? derived : asked).push(r);
      }
      if (derived.length) stops.push(derivatives.subscribe(() => derived.forEach(evaluate)));
      if (asked.length) {
        const poll = () => void refreshFor(asked).then(() => asked.forEach(evaluate));
        poll();
        const t = setInterval(poll, POLL_MS);
        stops.push(() => clearInterval(t));
      }
    };
    arrange();
    const offDocs = useLibrary.subscribe((s, prev) => {
      if (s.docs.alert !== prev.docs.alert) arrange();
    });
    const offMode = feed.onMode((s) => {
      // Levels crossed between two data sources are not market moves.
      if (s.mode === null) {
        memories.clear();
        liquidated.clear();
        technicals.clear();
        askedFor.clear();
      } else arrange();
    });
    return () => {
      for (const s of stops) s();
      offDocs();
      offMode();
    };
  });
}

export function saveAlert(rule: AlertRule): void {
  putDoc('alert', rule.id, { ...rule, updatedAt: Date.now() });
}
export function setAlertEnabled(id: string, enabled: boolean): void {
  const d = getDoc('alert', id);
  if (d) saveAlert({ ...d.data, enabled });
}

/** Alerts are typed the way they are shown: percentages as "5", dollars as "50M". */
export function parseMetric(metric: AlertMetric, text: string): number | null {
  const m = /^([+\-−]?[\d.,]+)\s*([kmbt%]?)$/i.exec(text.trim().replace(/^\$/, ''));
  if (!m) return null;
  const n = Number(m[1]!.replaceAll(',', '').replace('−', '-'));
  if (!Number.isFinite(n)) return null;
  const { unit } = ALERT_METRICS[metric];
  const suffix = m[2]!.toLowerCase();
  // A suffix that does not fit the figure is a slip, not something to skip over.
  const scale = { '': 1, k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[suffix];
  if (unit === 'usd') return scale && n > 0 ? n * scale : null;
  if (unit === 'index') return !suffix && n > 0 && n < 100 ? n : null;
  return !suffix || suffix === '%' ? n / 100 : null;
}
/** The reverse, for filling the field. */
export function metricText(metric: AlertMetric, v: number): string {
  const { unit } = ALERT_METRICS[metric];
  if (unit === 'index') return formatMetric(metric, v);
  if (unit !== 'usd') return String(Number((v * 100).toPrecision(6)));
  if (metric === 'price') return String(Number(v.toPrecision(7)));
  const [s, u] = v >= 1e9 ? [1e9, 'B'] : v >= 1e6 ? [1e6, 'M'] : [1, ''];
  return `${Number((v / s).toPrecision(4))}${u}`;
}
