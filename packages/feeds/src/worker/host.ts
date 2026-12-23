import { Engine } from '../engine.ts';
import { FeedError } from '../http.ts';
import { LiveSource } from '../live.ts';
import { SimSource } from '../sim/index.ts';
import type { DataSource, Topic } from '../source.ts';
import type { FromHost, HostOptions, ToHost } from './protocol.ts';

const PROBE_TIMEOUT_MS = 8_000;
/** After a fallback to simulated data. Soon at first, because many outages last only moments. */
const RECHECK_MS = 10_000;
const RECHECK_MAX_MS = 60_000;
const STATUS_MS = 2_000;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs the data layer: chooses live or simulated, serves requests and pushes batches. Lives in a worker. */
export class FeedHost {
  private readonly post: (m: FromHost) => void;
  private readonly createLive: (o: HostOptions) => LiveSource;
  private readonly topics = new Map<string, Topic>();
  private source: DataSource | null = null;
  private engine: Engine | null = null;
  private ready: Promise<DataSource> | null = null;
  private waiting: ((s: Promise<DataSource>) => void)[] = [];
  private options: HostOptions = { preference: 'auto' };
  private statusTimer: ReturnType<typeof setInterval> | null = null;
  private recheckTimer: ReturnType<typeof setTimeout> | undefined;
  /** Looks for live data right away instead of waiting for the timer. */
  private recheckNow: (() => void) | null = null;
  /** Bumped on every init so an earlier, slower decision cannot win. */
  private generation = 0;

  constructor(
    post: (m: FromHost) => void,
    createLive: (o: HostOptions) => LiveSource = (o) => new LiveSource(o),
  ) {
    this.post = post;
    this.createLive = createLive;
  }

  receive(m: ToHost): void {
    switch (m.t) {
      case 'init':
        this.init(m.options);
        return;
      case 'sub':
        this.topics.set(m.id, m.topic);
        this.engine?.subscribe(m.id, m.topic);
        return;
      case 'unsub':
        this.topics.delete(m.id);
        this.engine?.unsubscribe(m.id);
        return;
      case 'ack':
        this.engine?.ack();
        return;
      case 'interval':
        this.options.intervalMs = m.ms;
        this.engine?.setInterval(m.ms);
        return;
      case 'nudge':
        this.source?.nudge();
        this.recheckNow?.();
        return;
      case 'call':
        void this.call(m);
    }
  }

  private async call(m: Extract<ToHost, { t: 'call' }>): Promise<void> {
    try {
      const source = await (this.ready ?? new Promise<DataSource>((r) => this.waiting.push(r)));
      const value = await (source.api[m.method] as (arg: unknown) => Promise<unknown>)(m.arg);
      this.post({ t: 'result', id: m.id, value });
    } catch (e) {
      this.post({
        t: 'error',
        id: m.id,
        kind: e instanceof FeedError ? e.kind : 'network',
        message: messageOf(e),
        status: e instanceof FeedError ? e.status : undefined,
      });
    }
  }

  private init(options: HostOptions): void {
    this.stop();
    this.options = options;
    const gen = ++this.generation;
    this.post({ t: 'mode', state: { mode: null } });
    this.ready = this.choose(gen);
    for (const w of this.waiting.splice(0)) w(this.ready);
    void this.ready.then((source) => {
      if (gen !== this.generation) {
        source.close();
        return;
      }
      this.source = source;
      this.engine = new Engine(source, (batch) => this.post({ t: 'batch', batch }), options.intervalMs);
      for (const [id, topic] of this.topics) this.engine.subscribe(id, topic);
      this.statusTimer = setInterval(() => this.post({ t: 'status', venues: source.status() }), STATUS_MS);
      this.post({ t: 'status', venues: source.status() });
    });
  }

  private async choose(gen: number): Promise<DataSource> {
    const { preference, stress } = this.options;
    if (preference === 'demo') {
      this.post({ t: 'mode', state: { mode: 'demo', reason: 'Simulated data is selected in settings.' } });
      return new SimSource({ stress });
    }
    const live = this.createLive(this.options);
    const reached = probe(live);
    if (preference === 'live') {
      this.post({ t: 'mode', state: { mode: 'live' } });
      reached.catch((e) => {
        if (gen === this.generation) this.post({ t: 'mode', state: { mode: 'live', reason: messageOf(e) } });
      });
      return live;
    }
    try {
      await reached;
      if (gen === this.generation) this.post({ t: 'mode', state: { mode: 'live' } });
      return live;
    } catch (e) {
      live.close();
      if (gen === this.generation) {
        this.post({ t: 'mode', state: { mode: 'demo', reason: messageOf(e) } });
        this.recheck(gen, messageOf(e));
      }
      return new SimSource({ stress });
    }
  }

  /** Simulated and real prices must never mix, so a recovery is announced and the person decides when to switch. */
  private recheck(gen: number, reason: string, wait = RECHECK_MS): void {
    const look = async () => {
      clearTimeout(this.recheckTimer);
      this.recheckNow = null;
      const live = this.createLive(this.options);
      try {
        await probe(live);
        if (gen === this.generation)
          this.post({ t: 'mode', state: { mode: 'demo', reason, liveAvailable: true } });
      } catch {
        if (gen === this.generation) this.recheck(gen, reason, Math.min(RECHECK_MAX_MS, wait * 2));
      } finally {
        live.close();
      }
    };
    this.recheckNow = () => void look();
    this.recheckTimer = setTimeout(look, wait);
  }

  private stop(): void {
    if (this.statusTimer) clearInterval(this.statusTimer);
    clearTimeout(this.recheckTimer);
    this.recheckNow = null;
    this.engine?.close();
    this.source?.close();
    this.engine = null;
    this.source = null;
  }

  close(): void {
    this.generation++;
    this.stop();
  }
}

function probe(live: LiveSource): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new FeedError('timeout', 'The exchanges did not answer in time')),
      PROBE_TIMEOUT_MS,
    );
  });
  return Promise.race([live.probe(), late]).finally(() => clearTimeout(timer));
}
