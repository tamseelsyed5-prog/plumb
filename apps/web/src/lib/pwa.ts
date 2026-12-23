import { create } from 'zustand';
import { DEMO, PRODUCT } from '../config.ts';
import { fetchFirings } from './alerts.ts';
import { navigateTo } from './navigate.ts';
import { toast } from './toast.ts';

/** Chrome and Edge announce that the app can be installed. Safari never does. */
interface InstallEvent extends Event {
  prompt(): Promise<void>;
}
export const useInstall = create<{ ask: (() => void) | null }>()(() => ({ ask: null }));

export const isInstalled = (): boolean =>
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;
/** iPads say they are Macs, but no Mac has a touch screen. */
export const isIos = (): boolean =>
  /iPhone|iPad/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);

const CHECK_MS = 60 * 60_000;

async function registerWorker(): Promise<void> {
  const container = navigator.serviceWorker;
  const registration = await container.register('/sw.js');
  let accepted = false;
  const offer = (worker: ServiceWorker) =>
    toast(`A new version of ${PRODUCT} is ready`, {
      duration: null,
      action: {
        label: 'Reload',
        run: () => {
          accepted = true;
          worker.postMessage('activate');
        },
      },
    });
  // A page without a worker is on its first visit: what gets installed then is not an update.
  if (registration.waiting && container.controller) offer(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && container.controller) offer(worker);
    });
  });
  container.addEventListener('controllerchange', () => {
    if (accepted) location.reload();
  });
  let checkedAt = Date.now();
  const check = () => {
    if (document.hidden || Date.now() - checkedAt < CHECK_MS) return;
    checkedAt = Date.now();
    registration.update().catch(() => {});
  };
  setInterval(check, CHECK_MS);
  document.addEventListener('visibilitychange', check);
}

export function startApp(): void {
  if (DEMO) return;
  window.addEventListener('beforeinstallprompt', (e) => {
    // Offered in Settings instead of over the page.
    e.preventDefault();
    const { prompt } = { prompt: () => (e as InstallEvent).prompt() };
    useInstall.setState({ ask: () => void prompt().finally(() => useInstall.setState({ ask: null })) });
  });
  window.addEventListener('appinstalled', () => useInstall.setState({ ask: null }));
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent<{ type?: string; url?: string }>) => {
    if (e.data?.type === 'open' && e.data.url) navigateTo(e.data.url);
    if (e.data?.type === 'alert') void fetchFirings();
  });
  registerWorker().catch((e: unknown) => console.warn('The app will not work offline', e));
}
