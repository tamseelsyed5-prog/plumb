import type { DataMode } from '@plumb/core';
import type { Batch } from '../engine.ts';
import type { FailureKind } from '../http.ts';
import type { ApiMethod, Topic, VenueStatus } from '../source.ts';

/** `auto` uses live data when an exchange can be reached and simulated data, clearly labeled, when none can. */
export type ModePreference = 'auto' | 'live' | 'demo';

export interface HostOptions {
  preference: ModePreference;
  /** Base URL of a Plumb server's market API, when there is one. */
  remote?: string;
  relay?: string;
  /** Simulated update rate multiplier, for measuring performance. */
  stress?: number;
  /** Time between batches. */
  intervalMs?: number;
}

export interface ModeState {
  /** Null while deciding. */
  mode: DataMode | null;
  /** Why simulated data is showing, or why live data is not arriving. */
  reason?: string;
  /** Simulated data is showing, but an exchange has since become reachable. */
  liveAvailable?: boolean;
}

export type ToHost =
  | { t: 'init'; options: HostOptions }
  | { t: 'sub'; id: string; topic: Topic }
  | { t: 'unsub'; id: string }
  | { t: 'call'; id: number; method: ApiMethod; arg: unknown }
  | { t: 'ack' }
  | { t: 'interval'; ms: number }
  | { t: 'nudge' };

export type FromHost =
  | { t: 'batch'; batch: Batch }
  | { t: 'result'; id: number; value: unknown }
  | { t: 'error'; id: number; kind: FailureKind; message: string; status?: number }
  | { t: 'mode'; state: ModeState }
  | { t: 'status'; venues: VenueStatus[] };

/** A two-way pipe to the feed host: a worker in browsers, a direct call in tests. */
export interface Transport {
  post(m: ToHost): void;
  listen(cb: (m: FromHost) => void): void;
  close(): void;
}
