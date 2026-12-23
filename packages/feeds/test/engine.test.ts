import type { AssetTick, Bar, Trade } from '@plumb/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Batch, Engine } from '../src/engine.ts';
import { LiquidationLog } from '../src/liquidation-log.ts';
import type { DataSource, Topic } from '../src/source.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const HOUR = 3_600_000;
const tick = (base: string, price: number): AssetTick => ({
  base,
  venue: 'binance',
  kind: 'spot',
  price,
  change24h: 0,
  high24h: 0,
  low24h: 0,
  volume24h: 0,
  time: 0,
});
const bar = (time: number, close: number): Bar => ({ time, open: 1, high: 2, low: 1, close, volume: 1 });

function setup() {
  const emitters = new Map<string, (p: unknown) => void>();
  const stopped: string[] = [];
  const source = {
    subscribe: (t: Topic, emit: (p: unknown) => void) => {
      emitters.set(t.type, emit);
      return () => stopped.push(t.type);
    },
  } as unknown as DataSource;
  const batches: Batch[] = [];
  const engine = new Engine(source, (b) => batches.push(b), 100);
  return { engine, batches, stopped, emit: (type: string, p: unknown) => emitters.get(type)!(p) };
}

describe('Engine', () => {
  it('sends the latest value per asset, once per interval', () => {
    const { engine, batches, emit } = setup();
    engine.subscribe('t', { type: 'tickers' });
    for (let i = 0; i < 50; i++) emit('tickers', [tick('BTC', i), tick('ETH', i * 2)]);
    expect(batches).toHaveLength(0);
    vi.advanceTimersByTime(100);
    expect(batches).toHaveLength(1);
    expect((batches[0]![0]![1] as AssetTick[]).map((t) => [t.base, t.price])).toEqual([
      ['BTC', 49],
      ['ETH', 98],
    ]);
    engine.ack();
    vi.advanceTimersByTime(500);
    expect(batches).toHaveLength(1);
  });

  it('holds back while the receiver is busy, then sends everything as one batch', () => {
    const { engine, batches, emit } = setup();
    engine.subscribe('t', { type: 'tickers' });
    emit('tickers', [tick('BTC', 1)]);
    vi.advanceTimersByTime(100);
    for (let i = 2; i < 12; i++) {
      emit('tickers', [tick('BTC', i)]);
      vi.advanceTimersByTime(100);
    }
    expect(batches).toHaveLength(1);
    engine.ack();
    vi.advanceTimersByTime(100);
    expect(batches).toHaveLength(2);
    expect((batches[1]![0]![1] as AssetTick[])[0]!.price).toBe(11);
  });

  it('recovers when an acknowledgement is lost', () => {
    const { engine, batches, emit } = setup();
    engine.subscribe('t', { type: 'tickers' });
    emit('tickers', [tick('BTC', 1)]);
    vi.advanceTimersByTime(100);
    emit('tickers', [tick('BTC', 2)]);
    vi.advanceTimersByTime(6_000);
    expect(batches).toHaveLength(2);
  });

  it('keeps the closing state of a bar that ended between batches', () => {
    const { engine, batches, emit } = setup();
    engine.subscribe('b', { type: 'bar', key: 'k', tf: '1m' });
    emit('bar', [bar(0, 1.4)]);
    emit('bar', [bar(0, 1.5)]);
    emit('bar', [bar(60_000, 1.6)]);
    vi.advanceTimersByTime(100);
    expect((batches[0]![0]![1] as Bar[]).map((b) => [b.time, b.close])).toEqual([
      [0, 1.5],
      [60_000, 1.6],
    ]);
  });

  it('builds a book only when it is about to be sent', () => {
    const { engine, batches, emit } = setup();
    engine.subscribe('b', { type: 'book', base: 'BTC', kind: 'perp', venue: 'all', step: 1, depth: 10 });
    const build = vi.fn(() => ({ venue: 'all', time: 1, bids: [], asks: [] }));
    for (let i = 0; i < 40; i++) emit('book', build);
    expect(build).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(build).toHaveBeenCalledTimes(1);
    expect(batches).toHaveLength(1);
  });

  it('caps trade lists and stops unused subscriptions', () => {
    const { engine, batches, emit, stopped } = setup();
    engine.subscribe('x', { type: 'trades', base: 'BTC', kind: 'perp' });
    emit(
      'trades',
      Array.from({ length: 900 }, (_, i) => ({ id: String(i) }) as Trade),
    );
    vi.advanceTimersByTime(100);
    const list = batches[0]![0]![1] as Trade[];
    expect(list).toHaveLength(200);
    expect(list.at(-1)!.id).toBe('899');
    engine.unsubscribe('x');
    expect(stopped).toEqual(['trades']);
  });
});

describe('LiquidationLog', () => {
  const liq = (id: string, time: number, side: 'long' | 'short', notional: number, base = 'BTC') => ({
    id,
    time,
    venue: 'binance' as const,
    base,
    side,
    price: 1,
    notional,
  });

  it('ignores repeats and adds up buckets', () => {
    const log = new LiquidationLog();
    log.listen(0);
    const first = [
      liq('a', 10, 'long', 100),
      liq('b', HOUR + 5, 'short', 50),
      liq('c', HOUR + 6, 'long', 7, 'ETH'),
    ];
    expect(log.add(first, HOUR + 10).map((l) => l.id)).toEqual(['b', 'c']);
    const again = [first[1]!, liq('d', HOUR + 9, 'long', 1)];
    expect(log.add(again, HOUR + 10).map((l) => l.id)).toEqual(['d']);
    expect(log.history('BTC', '1h', 5, HOUR + 100)).toEqual([
      { time: 0, long: 100, short: 0 },
      { time: HOUR, long: 1, short: 50 },
    ]);
    expect(log.history(null, '1h', 1, HOUR + 100)).toEqual([{ time: HOUR, long: 8, short: 50 }]);
  });

  it('leaves out the time in which nobody was listening, instead of calling it calm', () => {
    const log = new LiquidationLog();
    expect(log.history(null, '1h', 24, 9 * HOUR)).toEqual([]);
    for (const h of [10, 11, 14]) log.listen(h * HOUR + 1);
    const hours = (interval: '1h' | '4h') =>
      log.history('BTC', interval, 24, 14 * HOUR).map((b) => [b.time / HOUR, b.long + b.short]);
    expect(hours('1h')).toEqual([
      [10, 0],
      [11, 0],
      [14, 0],
    ]);
    expect(hours('4h')).toEqual([
      [8, 0],
      [12, 0],
    ]);
    expect(log.since).toBe(10 * HOUR + 1);
  });

  it('counts late reports when they happened, but not as news, and not where nobody was listening', () => {
    const log = new LiquidationLog();
    for (const h of [10, 11]) log.listen(h * HOUR);
    const late = [
      liq('before', 9 * HOUR, 'long', 1_000),
      liq('heard', 11 * HOUR, 'long', 5),
      liq('asleep', 12 * HOUR, 'long', 1_000),
    ];
    // Something arrives, so somebody is listening again.
    expect(log.add(late, 13 * HOUR)).toEqual([]);
    expect(log.recent(10)).toEqual([]);
    const hours = () => log.history('BTC', '1h', 24, 13 * HOUR).map((b) => [b.time / HOUR, b.long]);
    const right = [
      [10, 0],
      [11, 5],
      [13, 0],
    ];
    expect(hours()).toEqual(right);
    // Heard before, even though it was not worth showing.
    log.add(late, 13 * HOUR);
    expect(hours()).toEqual(right);
  });

  it('hands on when it was listening together with the totals, so that both survive a restart', () => {
    const log = new LiquidationLog();
    log.listen(HOUR);
    log.add([liq('a', 2 * HOUR, 'short', 3)], 2 * HOUR);
    const next = new LiquidationLog();
    for (const { base, bucket } of log.takeUnsaved()) next.merge(base, bucket);
    expect(log.takeUnsaved()).toEqual([]);
    next.listen(4 * HOUR);
    expect(next.since).toBe(HOUR);
    expect(next.history(null, '1h', 24, 4 * HOUR)).toEqual([
      { time: HOUR, long: 0, short: 0 },
      { time: 2 * HOUR, long: 0, short: 3 },
      { time: 4 * HOUR, long: 0, short: 0 },
    ]);
  });

  it('forgets the oldest events first', () => {
    const log = new LiquidationLog(2);
    const [a, b, c] = [liq('a', 1, 'long', 1), liq('b', 2, 'long', 1), liq('c', 3, 'long', 1)];
    log.add([a, b, c], 4);
    expect(log.recent(10).map((l) => l.id)).toEqual(['b', 'c']);
    expect(log.add([b, c], 5)).toEqual([]);
    expect(log.add([a], 5)).toHaveLength(1);
  });

  it('starts from nothing after being cleared', () => {
    const log = new LiquidationLog();
    const event = liq('a', HOUR, 'long', 5);
    log.add([event], HOUR);
    log.clear();
    expect(log.recent(10)).toEqual([]);
    expect(log.takeUnsaved()).toEqual([]);
    expect(log.history('BTC', '1h', 24, 3 * HOUR)).toEqual([]);
    expect(log.since).toBeNull();
    expect(log.add([{ ...event, time: 3 * HOUR }], 3 * HOUR)).toHaveLength(1);
  });
});
