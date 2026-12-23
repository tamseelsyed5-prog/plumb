import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REST_HOSTS, SOCKET_ORIGINS } from '@plumb/feeds';
import { SimMarket } from '@plumb/feeds/sim';
import { type WebSocket, WebSocketServer } from 'ws';
import { binance, coinbase, coinGecko, deribit, fearGreed, hyperliquid, type Speaker } from './venues.ts';

/**
 * Stands in for the exchanges and data sources, so that live mode can be tested without them. It speaks their
 * protocols over real sockets: the browser is told that their names lead to this process, and the app cannot
 * tell the difference. Prices come from the simulated market.
 *
 * Bybit and OKX are never there, which is also what an outage looks like.
 */
export class Exchange {
  readonly market = new SimMarket();
  /** Hosts that refuse connections. */
  readonly down = new Set<string>();
  /** Hosts that answer everything with this status, such as 451 where the law forbids a service. */
  readonly status = new Map<string, number>();
  private readonly held = new Map<string, (() => void)[]>();
  /** Every request so far, as `host/path`. */
  readonly requests: string[] = [];
  /** Messages sent over sockets. */
  sent = 0;
  private readonly server: Server;
  private readonly speakers = new Map<string, Speaker>();
  private readonly clients = new Set<{ host: string; ws: WebSocket; topics: Set<string> }>();
  private readonly timer: ReturnType<typeof setInterval>;
  private beat = 0;

  private constructor(tls: { key: Buffer; cert: Buffer }) {
    for (const make of [binance, coinbase, hyperliquid, coinGecko, fearGreed, deribit]) {
      const speaker = make(this.market);
      for (const host of speaker.hosts) this.speakers.set(host, speaker);
    }
    this.server = createServer(tls, (req, res) => void this.handle(req, res));
    const sockets = new WebSocketServer({ noServer: true });
    this.server.on('upgrade', (req, socket, head) => {
      const host = hostOf(req);
      if (!this.speakers.get(host)?.say || this.down.has(host) || this.status.has(host)) socket.destroy();
      else sockets.handleUpgrade(req, socket, head, (ws) => this.connect(host, ws));
    });
    this.timer = setInterval(() => this.tick(), 100);
  }

  static async start(): Promise<Exchange> {
    const exchange = new Exchange(certificate());
    await new Promise<void>((done) => exchange.server.listen(0, '127.0.0.1', done));
    return exchange;
  }

  /** Starts a Chromium that takes this process for every host the app gets data from. */
  get launchOptions(): { args: string[]; env: Record<string, string> } {
    const { port } = this.server.address() as AddressInfo;
    const hosts = [...REST_HOSTS, ...SOCKET_ORIGINS.map((o) => new URL(o).hostname)];
    const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => !!e[1]));
    // These names lead back to this machine, so a proxy set for the outside world has no part in it.
    const direct = [env.no_proxy ?? env.NO_PROXY, ...hosts].filter(Boolean).join(',');
    return {
      args: [
        `--host-resolver-rules=${hosts.map((h) => `MAP ${h} 127.0.0.1:${port}`).join(',')}`,
        '--ignore-certificate-errors',
      ],
      env: { ...env, no_proxy: direct, NO_PROXY: direct },
    };
  }

  /** Drops a host's connections and refuses new ones until `restore`. */
  cut(...hosts: string[]): void {
    for (const h of hosts) this.down.add(h);
    for (const c of this.clients) if (this.down.has(c.host)) c.ws.terminate();
  }
  restore(...hosts: string[]): void {
    for (const h of hosts) this.down.delete(h);
  }

  /** Keeps every request to a host waiting until `release`. */
  hold(...hosts: string[]): void {
    for (const h of hosts) this.held.set(h, []);
  }
  release(...hosts: string[]): void {
    for (const h of hosts) {
      const waiting = this.held.get(h) ?? [];
      this.held.delete(h);
      for (const go of waiting) go();
    }
  }

  /** Says something out of turn to everyone who listens to `topic`. */
  send(host: string, topic: string, message: unknown): void {
    for (const c of this.clients)
      if (c.host === host && c.topics.has(topic)) c.ws.send(JSON.stringify(message));
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    for (const c of this.clients) c.ws.terminate();
    this.server.closeAllConnections();
    await new Promise((done) => this.server.close(done));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = hostOf(req);
    const url = new URL(req.url ?? '/', `https://${host}`);
    const headers = {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
    };
    const speaker = this.speakers.get(host);
    const refused = this.status.get(host);
    if (this.down.has(host) || !(speaker || refused)) return void req.socket.destroy();
    // A browser asks first before it sends JSON to another site.
    if (req.method === 'OPTIONS') return void res.writeHead(204, headers).end();
    this.requests.push(host + url.pathname);
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const waiting = this.held.get(host);
    if (waiting) await new Promise<void>((go) => waiting.push(go));
    const answer = refused
      ? { msg: 'Service unavailable from a restricted location' }
      : speaker!.answer({
          host,
          path: url.pathname,
          query: url.searchParams,
          body: raw ? JSON.parse(raw) : null,
          now: Date.now(),
        });
    res.writeHead(refused ?? (answer === undefined ? 404 : 200), headers);
    res.end(JSON.stringify(answer ?? { msg: 'Not found' }));
  }

  private connect(host: string, ws: WebSocket): void {
    const client = { host, ws, topics: new Set<string>() };
    this.clients.add(client);
    ws.on('close', () => this.clients.delete(client));
    ws.on('message', (raw) => {
      const { add, drop, reply } = this.speakers.get(host)!.hear!(host, JSON.parse(String(raw)));
      for (const t of add ?? []) client.topics.add(t);
      for (const t of drop ?? []) client.topics.delete(t);
      for (const r of reply ?? []) ws.send(JSON.stringify(r));
    });
  }

  private tick(): void {
    this.beat++;
    const now = Date.now();
    // One message for each stream and moment, however many listen to it.
    const said = new Map<string, string[]>();
    for (const { host, ws, topics } of this.clients)
      for (const topic of topics) {
        const key = `${host} ${topic}`;
        const messages =
          said.get(key) ??
          this.speakers.get(host)!.say!(host, topic, this.beat, now).map((m) => JSON.stringify(m));
        said.set(key, messages);
        for (const m of messages) ws.send(m);
        this.sent += messages.length;
      }
  }
}

const hostOf = (req: IncomingMessage): string => String(req.headers.host).replace(/:\d+$/, '');

/** Browsers insist on a certificate. This one is made on the spot and nobody else trusts it. */
function certificate(): { key: Buffer; cert: Buffer } {
  const dir = mkdtempSync(join(tmpdir(), 'plumb-exchange-'));
  try {
    const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
    const args = ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];
    execFileSync('openssl', [...args, '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=exchange'], {
      stdio: 'ignore',
    });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(dir, { recursive: true });
  }
}
