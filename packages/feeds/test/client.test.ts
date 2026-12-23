import type { AssetTick } from '@plumb/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedError } from '../src/http.ts';
import type { LiveSource } from '../src/live.ts';
import { SimSource } from '../src/sim/index.ts';
import { FeedClient, inlineTransport } from '../src/worker/client.ts';
import { FeedHost } from '../src/worker/host.ts';
import type { ModeState } from '../src/worker/protocol.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** Something that answers like the live source, backed by the simulator. */
const fakeLive = (probe: () => Promise<void>) => () => {
  const sim = new SimSource();
  return Object.assign(sim, { mode: 'live', probe }) as unknown as LiveSource;
};
const connect = (preference: 'auto' | 'live' | 'demo', probe: () => Promise<void>) =>
  new FeedClient(
    inlineTransport((post) => new FeedHost(post, fakeLive(probe))),
    { preference },
  );

describe('FeedClient', () => {
  it('answers requests made before a source was chosen', async () => {
    const client = connect('demo', async () => {});
    const universe = await client.api.universe();
    expect(universe.via).toBe('Simulated');
    expect(universe.data[0]!.base).toBe('BTC');
    client.close();
  });

  it('carries failures across with their kind', async () => {
    const client = connect('demo', async () => {});
    const error = await client.api.bars({ key: 'binance:perp:NOPE', tf: '1h', range: {} }).catch((e) => e);
    expect(error).toBeInstanceOf(FeedError);
    expect(error.message).toContain('NOPE');
    client.close();
  });

  it('shares one subscription between listeners and keeps it briefly after the last leaves', async () => {
    const client = connect('demo', async () => {});
    const a = vi.fn();
    const b = vi.fn();
    const stopA = client.subscribe({ type: 'tickers' }, a);
    const stopB = client.subscribe({ type: 'tickers' }, b);
    await vi.advanceTimersByTimeAsync(500);
    expect(a.mock.calls.length).toBeGreaterThan(1);
    expect(b.mock.calls.length).toBe(a.mock.calls.length);
    expect((a.mock.calls[0]![0] as AssetTick[]).length).toBeGreaterThan(100);
    stopA();
    stopB();
    const again = vi.fn();
    const stop = client.subscribe({ type: 'tickers' }, again);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(again).toHaveBeenCalled();
    stop();
    await vi.advanceTimersByTimeAsync(2_500);
    const n = again.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(again.mock.calls.length).toBe(n);
    client.close();
  });

  it('shows a book at once to a panel that opens later', async () => {
    const client = connect('demo', async () => {});
    const topic = { type: 'book', base: 'BTC', kind: 'perp', venue: 'binance', step: 1, depth: 5 } as const;
    client.subscribe(topic, () => {});
    await vi.advanceTimersByTimeAsync(300);
    const late = vi.fn();
    client.subscribe(topic, late);
    expect(late).toHaveBeenCalledTimes(1);
    client.close();
  });
});

describe('choosing a source', () => {
  const modes = (client: FeedClient) => {
    const seen: ModeState[] = [];
    client.onMode((s) => seen.push(s));
    return seen;
  };

  it('uses live data when it can', async () => {
    const client = connect('auto', async () => {});
    const seen = modes(client);
    await vi.advanceTimersByTimeAsync(10);
    expect(seen.map((s) => s.mode)).toEqual([null, 'live']);
    client.close();
  });

  it('looks for live data less and less often, and at once when the browser is back online', async () => {
    let up = false;
    let tries = 0;
    const client = connect('auto', async () => {
      tries++;
      if (!up) throw new FeedError('network', 'No exchange could be reached');
    });
    const seen = modes(client);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    // At the start, after 10, 30 and 70 seconds, and then every minute.
    expect(tries).toBe(4 + 8);
    up = true;
    client.nudge();
    client.nudge();
    await vi.advanceTimersByTimeAsync(10);
    expect(tries).toBe(13);
    expect(seen.at(-1)).toMatchObject({ mode: 'demo', liveAvailable: true });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(tries).toBe(13);
    client.close();
  });

  it('falls back to simulated data with a reason, and announces live data without switching to it', async () => {
    let up = false;
    const client = connect('auto', async () => {
      if (!up) throw new FeedError('network', 'No exchange could be reached');
    });
    const seen = modes(client);
    await vi.advanceTimersByTimeAsync(10);
    expect(seen.at(-1)).toEqual({ mode: 'demo', reason: 'No exchange could be reached' });
    up = true;
    await vi.advanceTimersByTimeAsync(10_100);
    expect(seen.at(-1)).toMatchObject({ mode: 'demo', liveAvailable: true });
    client.init({ preference: 'auto' });
    await vi.advanceTimersByTimeAsync(10);
    expect(client.mode.mode).toBe('live');
    client.close();
  });

  it('does not wait forever for exchanges that never answer', async () => {
    const client = connect('auto', () => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(8_100);
    expect(client.mode.mode).toBe('demo');
    client.close();
  });

  it('never replaces live data with simulated data when live was asked for', async () => {
    const client = connect('live', async () => {
      throw new FeedError('network', 'No exchange could be reached');
    });
    await vi.advanceTimersByTimeAsync(10);
    expect(client.mode).toEqual({ mode: 'live', reason: 'No exchange could be reached' });
    client.close();
  });
});
