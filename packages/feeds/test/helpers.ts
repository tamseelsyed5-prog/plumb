import type { AssetTick, Bar, Instrument, Level, Liquidation, Trade } from '@plumb/core';
import { vi } from 'vitest';
import type { ChannelRequest, StreamSink, VenueAdapter } from '../src/venues/types.ts';

export const instrument = (over: Partial<Instrument> = {}): Instrument => ({
  key: 'binance:perp:BTC',
  venue: 'binance',
  kind: 'perp',
  symbol: 'BTCUSDT',
  base: 'BTC',
  quote: 'USDT',
  multiplier: 1,
  contractSize: 1,
  tickSize: 0.1,
  ...over,
});

export class RecordingSink implements StreamSink {
  ticks: AssetTick[] = [];
  tradesSeen: Trade[] = [];
  snapshots: { bids: Level[]; asks: Level[]; time: number }[] = [];
  deltas: { bids: Level[]; asks: Level[]; time: number }[] = [];
  bars: { tf: string; bar: Bar }[] = [];
  liqs: Liquidation[] = [];
  tickers(t: AssetTick[]) {
    this.ticks.push(...t);
  }
  trades(_: Instrument, t: Trade[]) {
    this.tradesSeen.push(...t);
  }
  bookSnapshot(_: Instrument, bids: Level[], asks: Level[], time: number) {
    this.snapshots.push({ bids, asks, time });
  }
  bookDelta(_: Instrument, bids: Level[], asks: Level[], time: number) {
    this.deltas.push({ bids, asks, time });
  }
  bar(_: Instrument, tf: string, bar: Bar) {
    this.bars.push({ tf, bar });
  }
  liquidations(l: Liquidation[]) {
    this.liqs.push(...l);
  }
}

/** Feeds messages through a codec exactly as `VenueStream` would, with one request subscribed. */
export function decode(adapter: VenueAdapter, req: ChannelRequest, ...messages: unknown[]): RecordingSink {
  const sink = new RecordingSink();
  const topic = adapter.codec.route(req)!.topic;
  for (const m of messages) adapter.codec.decode(m, sink, (t) => (t === topic ? req : undefined));
  return sink;
}

/** Answers `fetch` from a table of URL fragments. The first match wins. */
export function mockFetch(
  routes: [match: string | RegExp, body: unknown | ((url: URL, init?: RequestInit) => unknown)][],
) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    for (const [match, body] of routes) {
      if (typeof match === 'string' ? !url.includes(match) : !match.test(url)) continue;
      const value = typeof body === 'function' ? await body(new URL(url), init) : body;
      return value instanceof Response ? value : Response.json(value);
    }
    return new Response('not mocked', { status: 404 });
  });
  vi.stubGlobal('fetch', fn);
  return { calls, fn };
}

/** A WebSocket that does what the test tells it to. */
export class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.all.push(this);
  }
  static create = (url: string) => new FakeSocket(url) as unknown as WebSocket;
  static get last() {
    return FakeSocket.all[FakeSocket.all.length - 1]!;
  }
  send(d: string) {
    this.sent.push(d);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  message(m: unknown) {
    this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) });
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
}
