import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: { url: string; revision: string | null }[] };

// ── The app without a connection ──────────────────────────────────────

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
clientsClaim();
// Every address is a page of the app, unless it belongs to the server or looks like a file.
const notPages = [/^\/api\//, /\.[a-z\d]{1,8}$/];
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: notPages }));
// The chart engine is not in the first download. It is kept from the first time a chart opens. File names carry
// a hash of their content, so a stored copy is never out of date.
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/assets/'),
  new CacheFirst({ cacheName: 'assets', plugins: [new ExpirationPlugin({ maxEntries: 12 })] }),
);

/** The page asks for this when the person has agreed to reload. */
self.addEventListener('message', (e) => {
  if (e.data === 'activate') void self.skipWaiting();
});

// ── Alerts from the server ────────────────────────────────────────────

interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/** Safari withdraws the permission from apps that receive a message without showing it. */
const mustShow = /^((?!chrome|chromium|android|firefox).)*safari/i.test(self.navigator.userAgent);

async function receive(m: PushMessage): Promise<void> {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const w of windows) w.postMessage({ type: 'alert' });
  // Someone looking at the app sees the alert there.
  const watching = windows.some((w) => w.visibilityState === 'visible');
  if (watching && !mustShow && m.tag !== 'test') return;
  await self.registration.showNotification(m.title, {
    body: m.body,
    tag: m.tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { url: m.url },
  });
}

self.addEventListener('push', (e) => {
  const message = e.data?.json() as PushMessage | undefined;
  if (message) e.waitUntil(receive(message));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { origin } = self.location;
  const target = new URL(String(e.notification.data?.url ?? '/'), origin);
  const url = target.origin === origin ? target.pathname + target.search : '/';
  e.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((w) => w.focused) ?? windows[0];
      if (!open) return void (await self.clients.openWindow(url));
      open.postMessage({ type: 'open', url });
      await open.focus();
    })(),
  );
});

/** The browser replaced this device's address, so the server needs the new one. */
self.addEventListener('pushsubscriptionchange', (event) => {
  const e = event as ExtendableEvent & {
    oldSubscription?: PushSubscription;
    newSubscription?: PushSubscription;
  };
  e.waitUntil(
    (async () => {
      const options = e.oldSubscription?.options;
      const next = e.newSubscription ?? (options && (await self.registration.pushManager.subscribe(options)));
      if (!next) return;
      await fetch('/api/alerts/devices', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(next),
      });
    })(),
  );
});
