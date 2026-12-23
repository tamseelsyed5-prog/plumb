export type SocketState = 'connecting' | 'open' | 'waiting' | 'closed';

export interface SocketOptions {
  url: string;
  onOpen(): void;
  onMessage(data: string): void;
  onState?(state: SocketState): void;
  /** Application-level keepalive, for venues that need one. */
  ping?: { everyMs: number; frame: string };
  /** Reconnect when nothing at all arrives for this long. A dead TCP connection otherwise looks merely quiet. */
  staleMs?: number;
  /** Injected in tests. */
  create?: (url: string) => WebSocket;
}

const BASE_DELAY = 500;
const MAX_DELAY = 30_000;

/** A WebSocket that reconnects with jittered backoff and notices when the line has gone dead. */
export class ReliableSocket {
  private ws: WebSocket | null = null;
  private attempts = 0;
  private lastMessage = 0;
  private reconnect: ReturnType<typeof setTimeout> | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  state: SocketState = 'closed';

  private readonly o: SocketOptions;

  constructor(o: SocketOptions) {
    this.o = o;
    this.open();
  }

  private set(state: SocketState): void {
    if (this.state === state) return;
    this.state = state;
    this.o.onState?.(state);
  }

  private open(): void {
    if (this.stopped) return;
    this.set('connecting');
    let ws: WebSocket;
    try {
      ws = this.o.create ? this.o.create(this.o.url) : new WebSocket(this.o.url);
    } catch {
      this.retry();
      return;
    }
    this.ws = ws;
    this.lastMessage = Date.now();
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.lastMessage = Date.now();
      this.set('open');
      this.o.onOpen();
    };
    ws.onmessage = (e: MessageEvent) => {
      if (this.ws !== ws) return;
      this.lastMessage = Date.now();
      // Only real traffic proves the connection is healthy; an accepted socket that drops at once must keep backing off.
      this.attempts = 0;
      if (typeof e.data === 'string') this.o.onMessage(e.data);
    };
    ws.onclose = () => {
      if (this.ws === ws) this.retry();
    };
    // An error is always followed by close, which does the work.
    ws.onerror = () => {};

    const every = Math.min(this.o.ping?.everyMs ?? 15_000, 15_000);
    let sincePing = 0;
    if (this.beat) clearInterval(this.beat);
    this.beat = setInterval(() => {
      if (Date.now() - this.lastMessage > (this.o.staleMs ?? 45_000)) {
        this.drop();
        return;
      }
      sincePing += every;
      if (this.o.ping && sincePing >= this.o.ping.everyMs) {
        sincePing = 0;
        this.send(this.o.ping.frame);
      }
    }, every);
  }

  private drop(): void {
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close();
    } catch {
      // Already closing.
    }
    this.retry();
  }

  private retry(): void {
    this.ws = null;
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    if (this.stopped || this.reconnect) return;
    this.set('waiting');
    const delay = Math.min(MAX_DELAY, BASE_DELAY * 2 ** this.attempts++) * (0.6 + Math.random() * 0.8);
    this.reconnect = setTimeout(() => {
      this.reconnect = null;
      this.open();
    }, delay);
  }

  /** Reconnects now instead of waiting out the backoff, e.g. when the browser comes back online. */
  nudge(): void {
    if (this.stopped || this.state !== 'waiting') return;
    if (this.reconnect) clearTimeout(this.reconnect);
    this.reconnect = null;
    this.attempts = 0;
    this.open();
  }

  send(frame: string): boolean {
    if (this.ws?.readyState !== 1) return false;
    this.ws.send(frame);
    return true;
  }

  close(): void {
    this.stopped = true;
    if (this.reconnect) clearTimeout(this.reconnect);
    if (this.beat) clearInterval(this.beat);
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close();
    } catch {
      // Already closing.
    }
    this.set('closed');
  }
}
