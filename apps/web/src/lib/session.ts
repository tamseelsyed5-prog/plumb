import {
  type AccessSnapshot,
  type FeatureKey,
  type FlagKey,
  type LimitKey,
  type Permission,
  type PlanId,
  type Role,
  resolveAccess,
  withinLimit,
} from '@plumb/access';
import { create } from 'zustand';
import { DEMO } from '../config.ts';
import { server } from './server.ts';
import { storage } from './storage.ts';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

/** What `GET /api/me` returns. */
export interface Me {
  user: SessionUser | null;
  access: AccessSnapshot;
  /** VAPID key, when the server can send push notifications. */
  pushKey: string | null;
  /** Sign-in providers besides email. */
  providers: string[];
  /** Whether new accounts can be made. */
  signUp: boolean;
  /** Whether the server can send email, which confirming an address and resetting a password need. */
  mail: boolean;
}

interface SessionState extends Me {
  /**
   * `none`: no server behind this copy of the app. Everything local still works.
   * `offline`: there is one, but it cannot be reached right now.
   */
  server: 'checking' | 'none' | 'offline' | 'ok';
  /** Local preview of a plan's limits. Changes what this screen shows, never what the server allows. */
  preview: PlanId | null;
}

const openAccess = (): AccessSnapshot => resolveAccess({ billingMode: 'open', user: null, now: Date.now() });

const KEY = 'plumb.session';
/** The last answer, so that the app opens the same way without a connection. The server never relies on it. */
function remembered(): Me | null {
  try {
    const me = JSON.parse(storage.get(KEY) ?? 'null') as Me | null;
    return me?.access?.limits && Array.isArray(me.providers) ? me : null;
  } catch {
    return null;
  }
}

export const useSession = create<SessionState>()(() => ({
  user: null,
  access: openAccess(),
  pushKey: null,
  providers: [],
  signUp: true,
  mail: false,
  ...(!DEMO && remembered()),
  server: DEMO ? 'none' : 'checking',
  preview: null,
}));

let checkedAt = 0;
export async function refreshSession(): Promise<void> {
  if (DEMO) return;
  checkedAt = Date.now();
  try {
    const me = await server<Me>('GET', '/me');
    storage.set(KEY, JSON.stringify(me));
    useSession.setState({ ...me, server: 'ok' });
  } catch {
    // Losing the connection is not signing out.
    useSession.setState({ server: storage.get(KEY) ? 'offline' : 'none' });
  }
}

const STALE_MS = 5 * 60_000;
export function startSession(): void {
  void refreshSession();
  if (DEMO) return;
  const check = () => {
    if (!document.hidden && Date.now() - checkedAt > STALE_MS) void refreshSession();
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('online', () => void refreshSession());
}

/** Whether this copy of the app has accounts at all. */
export const useHasServer = (): boolean => useSession((s) => s.server === 'ok' || s.server === 'offline');

export function previewPlan(plan: PlanId | null): void {
  useSession.setState({ preview: plan });
}

let previewed: { plan: PlanId; access: AccessSnapshot } | null = null;
/** The access rules in force on this screen. */
export function accessOf(s: SessionState): AccessSnapshot {
  if (!s.preview) return s.access;
  if (previewed?.plan !== s.preview)
    previewed = {
      plan: s.preview,
      access: resolveAccess({
        billingMode: 'subscription',
        user: null,
        subscription: { plan: s.preview, status: 'active', currentPeriodEnd: null, cancelAtPeriodEnd: false },
        now: Date.now(),
      }),
    };
  return previewed.access;
}

export const getAccess = (): AccessSnapshot => accessOf(useSession.getState());
export const useAccess = (): AccessSnapshot => useSession(accessOf);
export const useFeature = (f: FeatureKey): boolean => useSession((s) => accessOf(s).features[f]);
export const useFlag = (f: FlagKey): boolean => useSession((s) => accessOf(s).flags[f]);
export const useCan = (p: Permission): boolean => useSession((s) => s.access.permissions.includes(p));
/** Whether one more item fits the plan. */
export const useRoom = (l: LimitKey, count: number): boolean =>
  useSession((s) => withinLimit(accessOf(s), l, count));
