import { ReliableSocket, type SocketState } from './socket.ts';
import type { ChannelRequest, StreamCodec, StreamSink } from './venues/types.ts';

interface Connection {
  socket: ReliableSocket;
  topics: Map<string, ChannelRequest>;
  /** Wire subscriptions in use → how many topics rely on each. */
  wires: Map<string, number>;
  outbox: { subscribe: Set<string>; unsubscribe: Set<string> };
  idle: ReturnType<typeof setTimeout> | null;
}

export interface StreamStats {
  state: SocketState;
  /** Messages since the last read. */
  messages: number;
}

/** All of one venue's sockets: opens them on demand, batches (un)subscribes and restores everything after a reconnect. */
export class VenueStream {
  private readonly connections = new Map<string, Connection>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private messages = 0;

  private readonly codec: StreamCodec;
  private readonly sink: StreamSink;
  private readonly onState: () => void;
  private readonly create: ((url: string) => WebSocket) | undefined;
  /** Keep an unused socket this long, since panels often resubscribe right away. */
  private readonly idleMs: number;

  constructor(
    codec: StreamCodec,
    sink: StreamSink,
    onState: () => void = () => {},
    create?: (url: string) => WebSocket,
    idleMs = 5_000,
  ) {
    this.codec = codec;
    this.sink = sink;
    this.onState = onState;
    this.create = create;
    this.idleMs = idleMs;
  }

  private wire(topic: string): string {
    return this.codec.wireKey?.(topic) ?? topic;
  }

  private connect(url: string): Connection {
    const c: Connection = {
      topics: new Map(),
      wires: new Map(),
      outbox: { subscribe: new Set(), unsubscribe: new Set() },
      idle: null,
      socket: new ReliableSocket({
        url,
        ping: this.codec.ping,
        create: this.create,
        onState: () => this.onState(),
        onOpen: () => {
          for (const [t, req] of c.topics) this.codec.reset?.(t, req);
          c.outbox.subscribe.clear();
          c.outbox.unsubscribe.clear();
          if (c.wires.size)
            for (const f of this.codec.frames('subscribe', [...c.wires.keys()])) c.socket.send(f);
        },
        onMessage: (data) => {
          this.messages++;
          let m: unknown;
          try {
            m = JSON.parse(data);
          } catch {
            return; // Plain-text keepalives such as "pong".
          }
          try {
            this.codec.decode(m, this.sink, (t) => c.topics.get(t));
          } catch (e) {
            // One malformed message must not take the feed down.
            console.warn('[feeds] Dropped a message that could not be read', e);
          }
        },
      }),
    };
    this.connections.set(url, c);
    return c;
  }

  /** Returns false when the venue has no such stream. */
  add(req: ChannelRequest): boolean {
    const route = this.codec.route(req);
    if (!route) return false;
    const c = this.connections.get(route.url) ?? this.connect(route.url);
    if (c.idle) clearTimeout(c.idle);
    c.idle = null;
    if (c.topics.has(route.topic)) return true;
    c.topics.set(route.topic, req);
    const wire = this.wire(route.topic);
    const n = c.wires.get(wire) ?? 0;
    c.wires.set(wire, n + 1);
    if (n === 0 && !c.outbox.unsubscribe.delete(wire)) c.outbox.subscribe.add(wire);
    this.schedule();
    return true;
  }

  remove(req: ChannelRequest): void {
    const route = this.codec.route(req);
    const c = route ? this.connections.get(route.url) : undefined;
    if (!route || !c?.topics.delete(route.topic)) return;
    const wire = this.wire(route.topic);
    const n = (c.wires.get(wire) ?? 1) - 1;
    if (n > 0) c.wires.set(wire, n);
    else {
      c.wires.delete(wire);
      if (!c.outbox.subscribe.delete(wire)) c.outbox.unsubscribe.add(wire);
      this.schedule();
    }
    if (!c.topics.size) {
      c.idle = setTimeout(() => {
        c.socket.close();
        this.connections.delete(route.url);
        this.onState();
      }, this.idleMs);
    }
  }

  /** Whether the socket that carries this topic is open. */
  carries(req: ChannelRequest): boolean {
    const route = this.codec.route(req);
    const c = route ? this.connections.get(route.url) : undefined;
    return !!route && !!c?.topics.has(route.topic) && c.socket.state === 'open';
  }

  /** Drops and re-adds a topic to force a fresh snapshot. */
  restart(req: ChannelRequest): void {
    const route = this.codec.route(req);
    const c = route ? this.connections.get(route.url) : undefined;
    if (!route || !c?.topics.has(route.topic)) return;
    this.codec.reset?.(route.topic, req);
    const wire = this.wire(route.topic);
    for (const op of ['unsubscribe', 'subscribe'] as const)
      for (const f of this.codec.frames(op, [wire])) c.socket.send(f);
  }

  /** Small delay so mounting a screen full of panels sends one frame, not twenty. */
  private schedule(): void {
    this.flushTimer ??= setTimeout(() => {
      this.flushTimer = null;
      for (const c of this.connections.values()) {
        if (c.socket.state !== 'open') continue;
        for (const op of ['unsubscribe', 'subscribe'] as const) {
          const wires = [...c.outbox[op]];
          c.outbox[op].clear();
          if (wires.length) for (const f of this.codec.frames(op, wires)) c.socket.send(f);
        }
      }
    }, 20);
  }

  nudge(): void {
    for (const c of this.connections.values()) c.socket.nudge();
  }

  /** `null` when nothing is subscribed. */
  stats(): StreamStats | null {
    if (!this.connections.size) return null;
    const states = [...this.connections.values()].map((c) => c.socket.state);
    const state = states.includes('open') ? 'open' : states.includes('connecting') ? 'connecting' : 'waiting';
    const messages = this.messages;
    this.messages = 0;
    return { state, messages };
  }

  close(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    for (const c of this.connections.values()) {
      if (c.idle) clearTimeout(c.idle);
      c.socket.close();
    }
    this.connections.clear();
  }
}
