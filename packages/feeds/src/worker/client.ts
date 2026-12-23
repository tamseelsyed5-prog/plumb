import { type FailureKind, FeedError } from '../http.ts';
import type { ApiMethod, DataApi, Topic, TopicPayload, VenueStatus } from '../source.ts';
import { topicKey } from '../source.ts';
import type { FromHost, HostOptions, ModeState, ToHost, Transport } from './protocol.ts';

type Listener = (payload: never) => void;

interface Subscription {
  listeners: Set<Listener>;
  /** Kept so a panel that mounts later shows the current book at once. */
  last: unknown;
  closing: ReturnType<typeof setTimeout> | null;
}

/** Panels unmount and remount on every navigation; dropping the stream each time would make them flash empty. */
const GRACE_MS = 2_000;

type CreateHost = (post: (m: FromHost) => void) => { receive(m: ToHost): void; close(): void };

/**
 * Runs the host in a worker. Some embedded browsers refuse workers, at once or a moment later. The host then
 * runs on this thread instead and gets everything that was asked so far. `load` keeps that rare case out of the
 * first download.
 */
export function workerTransport(start: () => Worker, load: () => Promise<CreateHost>): Transport {
  let listener: (m: FromHost) => void = () => {};
  let worker: Worker | null = null;
  let inline: Transport | null = null;
  /** What was posted before the worker first answered. `null` once it has. */
  let unanswered: ToHost[] | null = [];
  const moveHere = () => {
    worker?.terminate();
    worker = null;
    void load().then((create) => {
      inline = inlineTransport(create);
      inline.listen((m) => listener(m));
      for (const m of unanswered ?? []) inline.post(m);
      unanswered = null;
    });
  };
  try {
    worker = start();
    worker.onmessage = (e: MessageEvent<FromHost>) => {
      unanswered = null;
      listener(e.data);
    };
    worker.onerror = () => {
      if (unanswered) moveHere();
    };
  } catch {
    moveHere();
  }
  return {
    post: (m) => {
      if (inline) return inline.post(m);
      unanswered?.push(m);
      worker?.postMessage(m);
    },
    listen: (cb) => {
      listener = cb;
    },
    close: () => {
      worker?.terminate();
      inline?.close();
    },
  };
}

/** Runs the host on the calling thread. */
export function inlineTransport(create: CreateHost): Transport {
  let listener: (m: FromHost) => void = () => {};
  const host = create((m) => queueMicrotask(() => listener(m)));
  return {
    post: (m) => host.receive(m),
    listen: (cb) => {
      listener = cb;
    },
    close: () => host.close(),
  };
}

const METHODS: Record<ApiMethod, true> = {
  instruments: true,
  universe: true,
  global: true,
  derivatives: true,
  technicals: true,
  assetTechnicals: true,
  bars: true,
  dailyCloses: true,
  openInterestHistory: true,
  fundingHistory: true,
  longShortHistory: true,
  liquidationHistory: true,
  recentLiquidations: true,
  options: true,
  fearGreed: true,
  news: true,
};

/** The UI's side of the data layer. */
export class FeedClient {
  private readonly transport: Transport;
  private readonly subs = new Map<string, Subscription>();
  private readonly calls = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  private readonly modeListeners = new Set<(s: ModeState) => void>();
  private readonly statusListeners = new Set<(s: VenueStatus[]) => void>();
  private nextId = 1;
  private modeState: ModeState = { mode: null };
  private statusState: VenueStatus[] = [];
  readonly api: DataApi;

  constructor(transport: Transport, options: HostOptions) {
    this.transport = transport;
    transport.listen((m) => this.receive(m));
    this.api = Object.fromEntries(
      (Object.keys(METHODS) as ApiMethod[]).map((method) => [
        method,
        (arg?: unknown) => this.call(method, arg),
      ]),
    ) as unknown as DataApi;
    this.init(options);
  }

  /** Starts over with new options. Subscriptions carry on against the new source. */
  init(options: HostOptions): void {
    for (const s of this.subs.values()) s.last = undefined;
    this.transport.post({ t: 'init', options });
  }

  private call(method: ApiMethod, arg: unknown): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.calls.set(id, { resolve, reject });
      this.transport.post({ t: 'call', id, method, arg });
    });
  }

  private receive(m: FromHost): void {
    switch (m.t) {
      case 'batch':
        for (const [id, payload] of m.batch) {
          const s = this.subs.get(id);
          if (!s) continue;
          s.last = payload;
          for (const l of s.listeners) l(payload as never);
        }
        // Sent after the listeners ran: if they were slow, the next batch waits for them.
        this.transport.post({ t: 'ack' });
        return;
      case 'result':
        this.calls.get(m.id)?.resolve(m.value);
        this.calls.delete(m.id);
        return;
      case 'error':
        this.calls.get(m.id)?.reject(new FeedError(m.kind as FailureKind, m.message, m.status));
        this.calls.delete(m.id);
        return;
      case 'mode':
        this.modeState = m.state;
        for (const l of this.modeListeners) l(m.state);
        return;
      case 'status':
        this.statusState = m.venues;
        for (const l of this.statusListeners) l(m.venues);
    }
  }

  /** Listeners on the same topic share one subscription. */
  subscribe<T extends Topic>(topic: T, listener: (payload: TopicPayload[T['type']]) => void): () => void {
    const id = topicKey(topic);
    let s = this.subs.get(id);
    if (!s) {
      s = { listeners: new Set(), last: undefined, closing: null };
      this.subs.set(id, s);
      this.transport.post({ t: 'sub', id, topic });
    }
    if (s.closing) clearTimeout(s.closing);
    s.closing = null;
    const sub = s;
    const l = listener as unknown as Listener;
    sub.listeners.add(l);
    if (topic.type === 'book' && sub.last !== undefined) l(sub.last as never);
    return () => {
      sub.listeners.delete(l);
      if (sub.listeners.size || sub.closing) return;
      sub.closing = setTimeout(() => {
        this.subs.delete(id);
        this.transport.post({ t: 'unsub', id });
      }, GRACE_MS);
    };
  }

  get mode(): ModeState {
    return this.modeState;
  }
  onMode(cb: (s: ModeState) => void): () => void {
    this.modeListeners.add(cb);
    return () => this.modeListeners.delete(cb);
  }

  get status(): VenueStatus[] {
    return this.statusState;
  }
  onStatus(cb: (s: VenueStatus[]) => void): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  setInterval(ms: number): void {
    this.transport.post({ t: 'interval', ms });
  }
  nudge(): void {
    this.transport.post({ t: 'nudge' });
  }
  close(): void {
    for (const s of this.subs.values()) if (s.closing) clearTimeout(s.closing);
    this.subs.clear();
    this.transport.close();
  }
}

export type { HostOptions, ModePreference, ModeState, Transport } from './protocol.ts';
