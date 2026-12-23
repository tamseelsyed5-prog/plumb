import { create } from 'zustand';
import { DEMO } from '../config.ts';
import { navigateTo } from './navigate.ts';
import { useSettings } from './settings.ts';

// The demo is shown inside other pages, which do not pass on the request for permission.
const supported = !DEMO && typeof Notification !== 'undefined';

/** Whether this device will show notifications, and whether a server can reach it while the app is closed. */
export const useNotifications = create<{
  permission: NotificationPermission | 'unsupported';
  push: boolean;
}>()(() => ({
  permission: supported ? Notification.permission : 'unsupported',
  push: false,
}));

export async function askToNotify(): Promise<boolean> {
  if (!supported) return false;
  const permission = await Notification.requestPermission();
  useNotifications.setState({ permission });
  if (permission === 'granted') useSettings.getState().set({ notifications: true });
  return permission === 'granted';
}

/** Shows a system notification when nobody is looking at the app. On screen, a toast is enough. */
export function notify(title: string, body: string, url: string): void {
  const { sound, notifications } = useSettings.getState();
  if (sound) chime();
  const { permission, push } = useNotifications.getState();
  // With push on, the server sends its own for the same event.
  if (!document.hidden || !notifications || permission !== 'granted' || push) return;
  showNotification(title, body, url).catch(() => {});
}

export async function showNotification(title: string, body: string, url: string): Promise<void> {
  const options: NotificationOptions = { body, icon: '/icons/icon-192.png', tag: title, data: { url } };
  // Phones only allow notifications through the service worker.
  const worker = await navigator.serviceWorker?.getRegistration();
  if (worker?.active) return worker.showNotification(title, options);
  const n = new Notification(title, options);
  n.onclick = () => {
    window.focus();
    navigateTo(url);
  };
}

let audio: AudioContext | null = null;
/** Two short notes. Synthesized, so there is no file to load. */
export function chime(): void {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    [660, 880].forEach((f, i) => {
      const at = ctx.currentTime + i * 0.12;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.12, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.26);
    });
  } catch {
    // Sound needs a click on the page first. The toast has already been shown.
  }
}
