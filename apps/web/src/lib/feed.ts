import { FeedClient, type HostOptions, type ModeState, workerTransport } from '@plumb/feeds/client';
import FeedWorker from '@plumb/feeds/worker?worker';
import { useSyncExternalStore } from 'react';
import { API_URL, DEMO } from '../config.ts';
import { UPDATE_INTERVAL, useSettings } from './settings.ts';

/** Slow enough that a background tab costs next to nothing, fast enough for alerts. */
const HIDDEN_INTERVAL_MS = 1_000;

function options(): HostOptions {
  const { dataMode, updateSpeed } = useSettings.getState();
  // `?stress=20` multiplies the simulated update rate. Used to measure performance, see docs/performance.md.
  const stress = Number(new URLSearchParams(location.search).get('stress')) || undefined;
  return {
    preference: DEMO || stress ? 'demo' : dataMode,
    remote: DEMO ? undefined : `${location.origin}${API_URL}/market`,
    relay: DEMO ? undefined : `${location.origin}${API_URL}/upstream`,
    intervalMs: UPDATE_INTERVAL[updateSpeed],
    stress,
  };
}

export const feed = new FeedClient(
  workerTransport(
    () => new FeedWorker({ name: 'feed' }),
    async () => {
      const { FeedHost } = await import('@plumb/feeds/host');
      return (post) => new FeedHost(post);
    },
  ),
  options(),
);
export const api = feed.api;

/** Starts over with the current settings, e.g. after switching between live and simulated data. */
export const reconnect = (): void => feed.init(options());

useSettings.subscribe((s, prev) => {
  if (s.dataMode !== prev.dataMode) reconnect();
  else if (s.updateSpeed !== prev.updateSpeed && !document.hidden)
    feed.setInterval(UPDATE_INTERVAL[s.updateSpeed]);
});

document.addEventListener('visibilitychange', () => {
  feed.setInterval(
    document.hidden ? HIDDEN_INTERVAL_MS : UPDATE_INTERVAL[useSettings.getState().updateSpeed],
  );
  if (!document.hidden) feed.nudge();
});
window.addEventListener('online', () => feed.nudge());

export const useMode = (): ModeState =>
  useSyncExternalStore(
    (cb) => feed.onMode(cb),
    () => feed.mode,
  );
export const useStatus = () =>
  useSyncExternalStore(
    (cb) => feed.onStatus(cb),
    () => feed.status,
  );
