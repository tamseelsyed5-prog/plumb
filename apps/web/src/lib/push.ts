import { DEMO } from '../config.ts';
import { useNotifications } from './notify.ts';
import { server } from './server.ts';
import { useSession } from './session.ts';
import { useSettings } from './settings.ts';

/** Keeps this device on the server's list for as long as someone is signed in and wants notifications here. */

const bytes = (base64url: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(base64url.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

async function manager(): Promise<PushManager | null> {
  const known = await navigator.serviceWorker?.getRegistration();
  // Without this check `ready` would wait forever on a page that has no worker, as in development.
  if (!known) return null;
  return (await navigator.serviceWorker.ready).pushManager ?? null;
}

function sameKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const used = subscription.options.applicationServerKey;
  return !!used && used.byteLength === key.length && new Uint8Array(used).every((b, i) => b === key[i]);
}

async function register(key: string): Promise<void> {
  const push = await manager();
  if (!push) return;
  const applicationServerKey = bytes(key);
  let subscription = await push.getSubscription();
  // Made for a server that has since changed its key.
  if (subscription && !sameKey(subscription, applicationServerKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await push.subscribe({ userVisibleOnly: true, applicationServerKey });
  await server('PUT', '/alerts/devices', subscription.toJSON());
  useNotifications.setState({ push: true });
}

/**
 * Takes this device off the list. Call it before signing out, while the server still knows who is asking. An
 * account that is deleted takes its devices with it.
 */
export async function stopPush(): Promise<void> {
  useNotifications.setState({ push: false });
  const subscription = await (await manager())?.getSubscription();
  if (!subscription) return;
  await server('DELETE', '/alerts/devices', { endpoint: subscription.endpoint }).catch(() => {});
  await subscription.unsubscribe();
}

let queue = Promise.resolve();
function arrange(): void {
  queue = queue
    .then(() => {
      const { user, pushKey, server: state } = useSession.getState();
      const { permission, push } = useNotifications.getState();
      const wanted = permission === 'granted' && useSettings.getState().notifications;
      if (!wanted) return push ? stopPush() : undefined;
      if (!user) useNotifications.setState({ push: false });
      else if (pushKey && state === 'ok' && !push) return register(pushKey);
    })
    // Brave, for one, has push switched off by default. Notifications then work while the app is open.
    .catch((e: unknown) => console.warn('Push notifications are not available', e));
}

export function startPush(): void {
  if (DEMO) return;
  arrange();
  useSession.subscribe((s, prev) => {
    if (s.user?.id === prev.user?.id && s.server === prev.server) return;
    if (s.user?.id !== prev.user?.id) useNotifications.setState({ push: false });
    arrange();
  });
  useNotifications.subscribe((s, prev) => s.permission !== prev.permission && arrange());
  useSettings.subscribe((s, prev) => s.notifications !== prev.notifications && arrange());
}
