import { CLOSED_TO_BROWSERS, REST_HOSTS } from './hosts.ts';

/** Why a request failed, so the UI can say something useful and callers can decide whether to try elsewhere. */
export type FailureKind =
  /** No response: offline, DNS, CORS or a firewall. Browsers do not say which. */
  | 'network'
  | 'timeout'
  | 'rate-limit'
  /** 451/403: the venue refuses this region or client. */
  | 'blocked'
  | 'http'
  | 'parse';

export class FeedError extends Error {
  readonly kind: FailureKind;
  readonly status: number | undefined;

  constructor(kind: FailureKind, message: string, status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.name = 'FeedError';
  }
  /** Retrying at once will not help; another source might. */
  get permanent(): boolean {
    return (
      this.kind === 'blocked' || (this.kind === 'http' && this.status !== undefined && this.status < 500)
    );
  }
}

export interface FetchOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Extra attempts after the first, for transient failures only. */
  retries?: number;
  /** Sent as a JSON POST when present. */
  body?: unknown;
  gate?: RequestGate;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(signal.reason);
    });
  });

const FIRST_PAUSE_MS = 5_000;
const LONGEST_PAUSE_MS = 40_000;

/** Limits concurrency and spacing per host, and pauses everything when the host asks for it. */
export class RequestGate {
  private active = 0;
  private nextStart = 0;
  private pausedUntil = 0;
  private lastPause = 0;
  private readonly queue: (() => void)[] = [];

  private readonly concurrency: number;
  private readonly spacingMs: number;

  constructor(concurrency = 6, spacingMs = 0) {
    this.concurrency = concurrency;
    this.spacingMs = spacingMs;
  }

  async run<T>(job: () => Promise<T>): Promise<T> {
    // A finished job hands its slot straight to the next in line, so the limit holds even for new arrivals.
    if (this.active >= this.concurrency) await new Promise<void>((r) => this.queue.push(r));
    else this.active++;
    try {
      const now = Date.now();
      const start = Math.max(now, this.nextStart);
      this.nextStart = start + this.spacingMs;
      if (start > now) await sleep(start - now);
      return await job();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    }
  }

  /** The host refused because there were too many requests. Waits longer when it has to say so again right after. */
  slowDown(askedMs = 0): void {
    const now = Date.now();
    // Sent before the pause began, so it says nothing new.
    if (now < this.pausedUntil) return;
    const again = now - this.pausedUntil < LONGEST_PAUSE_MS;
    const own = again ? Math.min(this.lastPause * 2, LONGEST_PAUSE_MS) : FIRST_PAUSE_MS;
    this.lastPause = own;
    this.pausedUntil = now + Math.min(askedMs || own, 120_000);
    this.nextStart = Math.max(this.nextStart, this.pausedUntil);
  }
}

const RELAY_FOR_MS = 10 * 60_000;
let relay: string | null = null;
/** Addresses that only answer through the relay, and until when to take that for granted. */
const relayed = new Map<string, number>();

/**
 * Browsers refuse to hand over an answer unless the exchange allows it. With a Plumb server around, such
 * requests go through it instead. An exchange that answers and declines is left alone.
 */
export function setRelay(base: string | null): void {
  relay = base;
  relayed.clear();
}

async function send(url: string, init: RequestInit): Promise<Response> {
  const u = new URL(url, 'http://localhost');
  const known = (REST_HOSTS as readonly string[]).includes(u.host);
  if (!relay || !known) return fetch(url, init);
  // One host may treat its addresses differently, so what is learned about one counts for its neighbors only.
  const place = u.host + u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
  const ask = async () => {
    const res = await fetch(`${relay}/${u.host}${u.pathname}${u.search}`, init);
    if (res.headers.has('x-relay')) return res;
    res.text().catch(() => {});
    // Something else answered: this server has no relay. If it only stumbled, it may have one.
    if (res.status < 500) relay = null;
    return null;
  };
  const closed = CLOSED_TO_BROWSERS.some((p) => place.startsWith(p));
  if (closed || (relayed.get(place) ?? 0) > Date.now()) {
    const res = await ask().catch(() => null);
    if (res) return res;
  }
  try {
    return await fetch(url, init);
  } catch (e) {
    if (!relay || closed || init.signal?.aborted) throw e;
    const res = await ask();
    if (!res) throw e;
    relayed.set(place, Date.now() + RELAY_FOR_MS);
    return res;
  }
}

async function attempt(url: string, opts: FetchOptions): Promise<unknown> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 10_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await send(url, {
      signal,
      ...(opts.body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(opts.body),
          }),
    });
  } catch (e) {
    if (opts.signal?.aborted) throw opts.signal.reason;
    const host = new URL(url, 'http://localhost').host;
    if (timeout.aborted) throw new FeedError('timeout', `${host} did not answer in time`);
    throw new FeedError(
      'network',
      `Could not reach ${host}${e instanceof Error && e.message ? ` (${e.message})` : ''}`,
    );
  }
  if (!res.ok) {
    // Until someone has read it, the answer keeps its connection.
    res.text().catch(() => {});
    const host = new URL(url, 'http://localhost').host;
    // 418 is Binance's "you ignored 429 and are now banned for a while".
    if (res.status === 429 || res.status === 418) {
      opts.gate?.slowDown(Number(res.headers.get('retry-after')) * 1000);
      throw new FeedError('rate-limit', `${host} asked us to slow down`, res.status);
    }
    if (res.status === 451 || res.status === 403) {
      throw new FeedError('blocked', `${host} is not available from here`, res.status);
    }
    throw new FeedError('http', `${host} answered ${res.status}`, res.status);
  }
  try {
    return await res.json();
  } catch {
    throw new FeedError('parse', `${new URL(url, 'http://localhost').host} sent something that is not JSON`);
  }
}

/** Limits count per minute, so a little patience turns a failed request into a late one. */
const RATE_LIMIT_RETRIES = 3;

/** JSON over HTTP with a timeout, bounded retries with jitter, and typed failures. */
// biome-ignore lint/suspicious/noExplicitAny: venue payloads are validated field by field where they are parsed.
export async function fetchJson(url: string, opts: FetchOptions = {}): Promise<any> {
  const run = () => attempt(url, opts);
  const retries = opts.retries ?? 1;
  for (let i = 0; ; i++) {
    try {
      return await (opts.gate ? opts.gate.run(run) : run());
    } catch (e) {
      if (opts.signal?.aborted || !(e instanceof FeedError) || e.permanent) throw e;
      if (i >= (e.kind === 'rate-limit' && opts.gate && retries ? RATE_LIMIT_RETRIES : retries)) throw e;
      await sleep(
        (e.kind === 'rate-limit' ? 2_000 : 400) * 2 ** i * (0.7 + Math.random() * 0.6),
        opts.signal,
      );
    }
  }
}

const SWEEP_MS = 5_000;

interface Entry {
  value: Promise<unknown>;
  /** From when on it has to be loaded again, and from when on nobody may be given the old one. */
  old: number;
  gone: number;
  loading: boolean;
}

/**
 * Remembers a value for `ttlMs` and shares one in-flight request between concurrent callers. Failures are not
 * kept. For another `staleMs`, callers get the old value at once while a new one is loaded for the next.
 */
export class TtlCache {
  private readonly entries = new Map<string, Entry>();
  private sweepAt = 0;

  get<T>(key: string, ttlMs: number, load: () => Promise<T>, staleMs = 0): Promise<T> {
    const now = Date.now();
    this.sweep(now);
    const hit = this.entries.get(key);
    if (hit && (now < hit.old || (hit.loading && now < hit.gone))) return hit.value as Promise<T>;
    const value = load();
    const fresh: Entry = { value, old: now + ttlMs, gone: now + ttlMs + staleMs, loading: true };
    const instead = hit && now < hit.gone ? hit : null;
    if (instead) instead.loading = true;
    else this.entries.set(key, fresh);
    value.then(
      () => {
        fresh.loading = false;
        if (instead && this.entries.get(key) === instead) this.entries.set(key, fresh);
      },
      () => {
        if (instead) instead.loading = false;
        else if (this.entries.get(key) === fresh) this.entries.delete(key);
      },
    );
    return (instead?.value ?? value) as Promise<T>;
  }

  /** How many values are held. */
  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  /** Lets go of everything that is too old to be used, or a server would collect answers for as long as it runs. */
  private sweep(now: number): void {
    if (now < this.sweepAt) return;
    this.sweepAt = now + SWEEP_MS;
    for (const [key, e] of this.entries) if (now >= e.gone) this.entries.delete(key);
  }
}
