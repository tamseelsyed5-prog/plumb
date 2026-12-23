import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchJson, RequestGate, TtlCache } from '../src/http.ts';
import { mockFetch } from './helpers.ts';

const URL_ = 'https://api.test/x';
const refused = (headers?: Record<string, string>) => new Response('', { status: 429, headers });

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('an exchange that asks for fewer requests', () => {
  it('is given time, so the answer comes late instead of not at all', async () => {
    let refusals = 2;
    const times: number[] = [];
    mockFetch([
      [
        'api.test',
        () => {
          times.push(Date.now() - 1_000_000);
          return refusals-- > 0 ? refused() : { ok: 1 };
        },
      ],
    ]);
    const answer = fetchJson(URL_, { gate: new RequestGate() });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await answer).toEqual({ ok: 1 });
    // Five seconds, then ten, because five were not enough.
    expect(times).toEqual([0, 5_000, 15_000]);
  });

  it('pauses everything that goes to the same place, once', async () => {
    const times: number[] = [];
    mockFetch([
      [
        'api.test',
        () => {
          times.push(Date.now() - 1_000_000);
          return Date.now() < 1_004_000 ? refused() : { ok: 1 };
        },
      ],
    ]);
    const gate = new RequestGate(3);
    const all = Promise.all([1, 2, 3, 4, 5].map((i) => fetchJson(`${URL_}${i}`, { gate })));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await all).toHaveLength(5);
    // Three refusals at the same moment are one request to slow down, not three.
    expect(times).toEqual([0, 0, 0, 5_000, 5_000, 5_000, 5_000, 5_000]);
  });

  it('says how long to wait, and is believed', async () => {
    const times: number[] = [];
    mockFetch([
      [
        'api.test',
        () => {
          times.push(Date.now() - 1_000_000);
          return times.length === 1 ? refused({ 'retry-after': '30' }) : { ok: 1 };
        },
      ],
    ]);
    const answer = fetchJson(URL_, { gate: new RequestGate() });
    await vi.advanceTimersByTimeAsync(40_000);
    await answer;
    expect(times).toEqual([0, 30_000]);
  });

  it('is not asked forever, and not at all when the caller cannot wait', async () => {
    const { calls } = mockFetch([['api.test', () => refused()]]);
    const patient = fetchJson(URL_, { gate: new RequestGate() });
    const failed = expect(patient).rejects.toMatchObject({ kind: 'rate-limit' });
    await vi.advanceTimersByTimeAsync(120_000);
    await failed;
    expect(calls).toHaveLength(4);
    await expect(fetchJson(URL_, { gate: new RequestGate(), retries: 0 })).rejects.toMatchObject({
      kind: 'rate-limit',
    });
    expect(calls).toHaveLength(5);
  });
});

it('tries once more after a passing failure, and not after a refusal', async () => {
  let n = 0;
  const { calls } = mockFetch([
    ['/flaky', () => (n++ ? { ok: 1 } : new Response('', { status: 502 }))],
    ['/closed', () => new Response('', { status: 451 })],
  ]);
  const answer = fetchJson('https://api.test/flaky');
  await vi.advanceTimersByTimeAsync(2_000);
  expect(await answer).toEqual({ ok: 1 });
  await expect(fetchJson('https://api.test/closed')).rejects.toMatchObject({ kind: 'blocked' });
  expect(calls).toHaveLength(3);
});

describe('an answer nobody wants', () => {
  it('is read to its end all the same, or it would keep its connection', async () => {
    const refused = new Response('not in your country', { status: 451 });
    vi.stubGlobal('fetch', async () => refused);
    await expect(fetchJson('https://fapi.binance.com/fapi/v1/time')).rejects.toMatchObject({ status: 451 });
    expect(refused.bodyUsed).toBe(true);
  });
});

describe('TtlCache', () => {
  const counter = () => {
    let n = 0;
    return vi.fn(async () => ++n);
  };

  it('asks once for as long as the answer is good, and again after a failure', async () => {
    const cache = new TtlCache();
    const load = counter();
    expect(await Promise.all([cache.get('a', 100, load), cache.get('a', 100, load)])).toEqual([1, 1]);
    vi.advanceTimersByTime(100);
    expect(await cache.get('a', 100, load)).toBe(2);
    const broken = vi.fn(async () => Promise.reject(new Error('down')));
    await expect(cache.get('b', 100, broken)).rejects.toThrow('down');
    await expect(cache.get('b', 100, broken)).rejects.toThrow('down');
    expect(broken).toHaveBeenCalledTimes(2);
  });

  it('can hand out the old answer while it fetches the new one', async () => {
    const cache = new TtlCache();
    const load = counter();
    const get = (job = load) => cache.get('a', 100, job, 1_000);
    expect(await get()).toBe(1);
    vi.advanceTimersByTime(200);
    // Everyone who asks meanwhile gets the old one, and only one request goes out.
    expect(await Promise.all([get(), get()])).toEqual([1, 1]);
    expect(load).toHaveBeenCalledTimes(2);
    expect(await get()).toBe(2);
    // One that cannot be renewed stays as long as it may.
    vi.advanceTimersByTime(200);
    const broken = vi.fn(async (): Promise<number> => Promise.reject(new Error('down')));
    expect(await get(broken)).toBe(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(await get(broken)).toBe(2);
    expect(broken).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1_000);
    await expect(get(broken)).rejects.toThrow('down');
  });

  it('does not collect answers nobody asks for anymore', async () => {
    const cache = new TtlCache();
    for (let i = 0; i < 100; i++) await cache.get(`k${i}`, 100, counter());
    expect(cache.size).toBe(100);
    vi.advanceTimersByTime(10_000);
    await cache.get('new', 100, counter());
    expect(cache.size).toBe(1);
  });
});
